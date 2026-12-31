"""A single, foreground desktop session with explicit host consent."""

import argparse
import asyncio
import secrets
import shutil
import ssl
import sys
from pathlib import Path

from aiohttp import web

from session import Session

DIST = Path(__file__).resolve().parent / "dist"


class Room:
    def __init__(
        self,
        demo,
        control,
        *,
        folder=None,
        clipboard=False,
        monitors=False,
        monitor=None,
        inbox=None,
    ):
        if inbox and not demo:
            raise ValueError("批量收件仅供练习桌面使用")
        self.inbox = inbox
        self.folder = folder
        self.clipboard = clipboard
        self.monitors = monitors
        self.monitor = monitor
        self.active = None
        self.demo = demo
        self.control = control
        self.code = secrets.token_urlsafe(16)
        self.busy = False
        self.done = asyncio.Event()

    async def approve(self, peer):
        if self.demo and self.inbox:
            mode = "查看并操作" if self.control else "查看"
            print(
                f"{peer} 请求{mode}练习桌面。收件目录 {self.inbox}，每批单独确认。输入 YES 配对，其他内容拒绝。",
                flush=True,
            )
            return (await asyncio.to_thread(sys.stdin.readline)).strip() == "YES"
        if self.demo:
            return True
        mode = "查看并操作" if self.control else "查看"
        screen = "全部显示器" if self.monitors else "主屏幕"
        extra = []
        if self.folder:
            extra.append(f"双向文件交换 {self.folder}")
        if self.clipboard:
            extra.append("文字剪贴板读取" + ("和写入" if self.control else ""))
        if self.monitor:
            extra.append("系统输出声音")
        details = "，同时授权" + "、".join(extra) if extra else ""
        reply = await asyncio.to_thread(
            input,
            f"{peer} 请求{mode}你的{screen}{details}。输入 YES 接受本次连接，其他内容拒绝 > ",
        )
        return reply.strip() == "YES"

    async def handle(self, request):
        if request.headers.get("Origin") != f"{request.scheme}://{request.host}":
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse(max_msg_size=128 * 1024, heartbeat=15, compress=False)
        await ws.prepare(request)
        try:
            code = await ws.receive_str(timeout=15)
        except (TimeoutError, TypeError):
            await ws.close()
            return ws
        if (
            self.busy
            or not self.code
            or not secrets.compare_digest(self.code.encode(), code.encode())
        ):
            await ws.close(code=4001, message=b"invalid code or busy")
            return ws
        self.busy = True
        try:
            await ws.send_json({"state": "pending"})
            kind = {"agent": "Agent", "terminal": "终端", "gallery": "设备墙"}.get(
                request.headers.get("X-Pairdesk-Client"), "浏览器"
            )
            if not await self.approve(f"{kind} {request.remote}"):
                await ws.close(code=4002, message=b"declined")
                return ws
            self.code = ""
            print("会话已开始，随时按 Ctrl+C 结束。", flush=True)
            self.active = Session(self, ws, gallery=kind == "设备墙")
            await self.active.run()
        except Exception as exc:
            print(f"共享已中止，{exc}", flush=True)
            await ws.close(code=4010, message=b"capture error")
        finally:
            self.active = None
            self.busy = False
            if not self.code:
                self.done.set()
        return ws

    async def transfer(self, request):
        if not self.active or not self.active.files:
            raise web.HTTPForbidden()
        return await self.active.files.transfer(request)


def app_for(room):
    app = web.Application()

    async def page(request):
        return web.FileResponse(
            DIST / "index.html",
            headers={
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "no-referrer",
                "Cache-Control": "no-store",
                "Content-Security-Policy": "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
            },
        )

    app.router.add_get("/", page)
    app.router.add_get("/desk", room.handle)
    app.router.add_route("*", "/files", room.transfer)
    app.router.add_static("/assets/", DIST / "assets")
    return app


async def serve(args):
    if not (DIST / "index.html").exists():
        raise SystemExit("请先运行 npm ci 和 npm run build")
    context = None
    if args.cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(args.cert, args.key)
    elif args.host not in ("localhost", "127.0.0.1", "::1"):
        raise SystemExit("非本机访问需要 --cert 和 --key 提供 HTTPS 证书")
    if args.folder and not args.folder.is_dir():
        raise SystemExit("--folder 需要主机上已有的共享目录")
    if (
        args.monitor
        and not args.demo
        and (not args.monitor.endswith(".monitor") or not shutil.which("ffmpeg"))
    ):
        raise SystemExit("音频需要 FFmpeg 与 PulseAudio 输出监视器，名称以 .monitor 结尾")
    if args.inbox and (not args.demo or not args.inbox.is_dir()):
        raise SystemExit("--inbox 只接受练习桌面上已有的收件目录")
    room = Room(
        args.demo,
        args.control,
        folder=args.folder,
        inbox=args.inbox,
        clipboard=args.clipboard,
        monitors=args.monitors,
        monitor=args.monitor or ("practice" if args.demo else None),
    )
    runner = web.AppRunner(app_for(room), access_log=None, shutdown_timeout=2)
    await runner.setup()
    site = web.TCPSite(runner, args.host, args.port, ssl_context=context)
    await site.start()
    ip = f"[{args.host}]" if ":" in args.host else args.host
    protocol = "https" if context else "http"
    print(f"{protocol}://{ip}:{runner.addresses[0][1]}", flush=True)
    print("一次性连接码", room.code, flush=True)
    print(
        "练习桌面" if args.demo else "主屏幕 · 需要本机确认",
        "可操作" if args.control else "只读",
        flush=True,
    )
    try:
        await room.done.wait()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--demo", action="store_true", help="use only the practice desktop")
    p.add_argument("--control", action="store_true", help="also allow mouse and keyboard")
    p.add_argument("--folder", type=Path, help="explicit folder for bidirectional file exchange")
    p.add_argument("--inbox", type=Path, help="接收设备墙确认后的练习文件，须同时开启 --demo")
    p.add_argument("--monitors", action="store_true", help="allow viewer to switch monitors")
    p.add_argument(
        "--clipboard", action="store_true", help="allow explicit text clipboard exchange"
    )
    p.add_argument("--monitor", help="PulseAudio output name ending in .monitor")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", default=8787, type=int)
    p.add_argument("--cert")
    p.add_argument("--key")
    try:
        asyncio.run(serve(p.parse_args()))
    except KeyboardInterrupt:
        print("共享已停止")
