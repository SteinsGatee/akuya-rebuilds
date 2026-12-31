"""A single, foreground desktop session with explicit host consent."""

import argparse
import asyncio
import contextlib
import secrets
import ssl
from pathlib import Path

from aiohttp import WSMsgType, web
from desktop import Controls, Desktop, Practice

DIST = Path(__file__).resolve().parent / "dist"


class Room:
    def __init__(self, demo, control):
        self.demo = demo
        self.control = control
        self.code = secrets.token_urlsafe(16)
        self.busy = False
        self.done = asyncio.Event()

    async def approve(self, peer):
        if self.demo:
            return True
        mode = "查看并操作" if self.control else "查看"
        reply = await asyncio.to_thread(
            input, f"{peer} 请求{mode}你的主屏幕。输入 YES 接受此次连接，其他内容拒绝 > "
        )
        return reply.strip() == "YES"

    async def handle(self, request):
        if request.headers.get("Origin") != f"{request.scheme}://{request.host}":
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse(max_msg_size=2048, heartbeat=15)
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
        await ws.send_json({"state": "pending"})
        try:
            if not await self.approve(request.remote):
                await ws.close(code=4002, message=b"declined")
                return ws
            self.code = ""
            print("会话已开始，随时按 Ctrl+C 结束。", flush=True)
            await self.session(ws)
        except Exception as exc:
            print(f"共享已中止，{exc}", flush=True)
            await ws.close(code=4010, message=b"capture error")
        finally:
            self.busy = False
            if not self.code:
                self.done.set()
        return ws

    async def session(self, ws):
        desk = Practice() if self.demo else Desktop(self.control)
        controls = Controls(desk)

        async def stream():
            try:
                while not ws.closed:
                    await ws.send_bytes(desk.frame())
                    await asyncio.sleep(0.095)
            except ConnectionResetError:
                return
            except Exception:
                await ws.close(code=4010, message=b"capture error")
                raise

        await ws.send_json(
            {
                "state": "active",
                "control": self.control,
                "demo": self.demo,
                "width": desk.width,
                "height": desk.height,
            }
        )
        frames = asyncio.create_task(stream())
        try:
            async for msg in ws:
                if msg.type == WSMsgType.TEXT and self.control:
                    event = msg.json()
                    if isinstance(event, dict):
                        controls.event(event)
                        if self.demo:
                            await ws.send_json(
                                {"state": "practice", "clicks": desk.clicks, "typed": desk.typed}
                            )
        finally:
            frames.cancel()
            try:
                controls.reset()
            finally:
                desk.close()
                with contextlib.suppress(asyncio.CancelledError):
                    await frames


def app_for(room):
    app = web.Application()

    async def page(request):
        return web.FileResponse(
            DIST / "index.html",
            headers={
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "no-referrer",
                "Cache-Control": "no-store",
                "Content-Security-Policy": "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
            },
        )

    app.router.add_get("/", page)
    app.router.add_get("/desk", room.handle)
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
    room = Room(args.demo, args.control)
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
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", default=8787, type=int)
    p.add_argument("--cert")
    p.add_argument("--key")
    try:
        asyncio.run(serve(p.parse_args()))
    except KeyboardInterrupt:
        print("共享已停止")
