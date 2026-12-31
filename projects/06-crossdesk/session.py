"""The host owns every permission and may stop or pause a live session."""

import asyncio
import contextlib
import os
import sys
import threading
import time
from io import BytesIO

from aiohttp import WSMsgType

from delivery import CHUNK, Inbox
from desktop import Controls, Desktop, Practice
from exchange import Exchange
from media import Link


class Session:
    def __init__(self, room, ws, *, gallery=False):
        self.ws = ws
        self.room = room
        self.desk = Practice() if room.demo else Desktop(room.control, room.monitors)
        self.controls = Controls(self.desk)
        self.wall_mode = "overview" if gallery else None
        self.files = Exchange(room.folder) if room.folder and not gallery else None
        self.inbox = Inbox(room.inbox, ws) if gallery and room.demo and room.inbox else None
        self.fps = 10
        self.quality = 78
        self.control = room.control
        self.paused = False
        self.link = None
        self.practice_clip = ""

    async def info(self, initial=False):
        await self.ws.send_json(
            dict(
                state="active" if initial else "settings",
                control=self.control and not self.paused,
                demo=self.room.demo,
                paused=self.paused,
                width=self.desk.width,
                height=self.desk.height,
                screen=self.desk.index,
                displays=self.desk.displays,
                fps=self.fps,
                quality=self.quality,
                files=self.files.token if self.files and not self.paused else None,
                clipboard=self.room.clipboard and not self.paused,
                audio=bool(self.room.monitor),
                inbox=bool(self.inbox) and not self.paused,
            )
        )

    async def local(self, cmd):
        if self.ws.closed:
            return
        if self.inbox and cmd.startswith(("y ", "n ")):
            await self.inbox.answer(cmd)
            return
        if cmd == "q":
            await self.ws.close(code=1000, message=b"host ended session")
            return
        if cmd == "p":
            self.controls.reset()
            self.paused = not self.paused
            if self.files:
                self.files.paused = self.paused
            if self.inbox and self.paused:
                await self.inbox.stop("cancelled", "主机已暂停")
        elif cmd == "v":
            self.controls.reset()
            self.control = False
        elif cmd == "c" and self.room.control:
            self.control = True
        else:
            return
        await self.info()
        print(
            "本机已暂停" if self.paused else "允许控制" if self.control else "仅可查看", flush=True
        )

    def local_panel(self):
        if not self.inbox and (self.room.demo or not sys.stdin.isatty()):
            return
        loop = asyncio.get_running_loop()

        def console():
            print(
                "本机控制   p 暂停或继续   v 收回控制   c 恢复已授权控制   q 断开。输入后按回车。",
                flush=True,
            )
            pending = b""
            while not self.ws.closed and not loop.is_closed():
                chunk = os.read(sys.stdin.fileno(), 256)
                if not chunk:
                    if self.inbox and not self.ws.closed and not loop.is_closed():
                        asyncio.run_coroutine_threadsafe(self.local("q"), loop)
                    return
                lines = (pending + chunk).split(b"\n")
                pending = lines.pop()
                for line in lines:
                    cmd = line.decode(errors="replace").strip().lower()
                    if self.ws.closed or loop.is_closed():
                        return
                    asyncio.run_coroutine_threadsafe(self.local(cmd), loop)
                    if cmd == "q":
                        return

        threading.Thread(target=console, daemon=True).start()

    async def images(self):
        try:
            while not self.ws.closed:
                now = time.monotonic()
                small = self.wall_mode == "overview"
                if not self.paused and not self.link and self.wall_mode != "hidden":
                    await self.ws.send_bytes(self.desk.frame(50 if small else self.quality))
                fps = 3 if small else self.fps
                await asyncio.sleep(max(0.002, 1 / fps - (time.monotonic() - now)))
        except ConnectionResetError:
            return
        except Exception:
            await self.ws.close(code=4010, message=b"capture error")
            raise

    async def stop_video(self):
        link, self.link = self.link, None
        if link:
            await link.close()

    async def handle(self, msg):
        kind = msg.get("kind")
        if kind == "ping":
            await self.ws.send_json({"state": "pong", "sent": msg.get("sent")})
            return
        if kind == "jpeg":
            await self.stop_video()
            await self.ws.send_json({"state": "jpeg"})
            return
        if kind == "wall-view" and self.wall_mode is not None:
            if msg.get("mode") in ("hidden", "overview", "focused"):
                self.wall_mode = msg["mode"]
            return
        if kind == "delivery-offer":
            if not self.inbox or self.paused:
                await self.ws.send_json(
                    {
                        "state": "delivery",
                        "id": msg.get("id"),
                        "phase": "failed",
                        "received": 0,
                        "text": "主机未开放练习收件",
                    }
                )
            else:
                await self.inbox.offer(msg["id"], msg["files"])
            return
        if kind == "delivery-cancel" and self.inbox:
            if msg.get("id") == self.inbox.serial:
                await self.inbox.stop("cancelled", "操作者撤回本批文件")
            return
        if self.paused:
            return
        if kind == "settings":
            monitor = msg.get("screen", self.desk.index)
            fps = msg.get("fps", self.fps)
            quality = msg.get("quality", self.quality)
            if type(monitor) is not int or not 0 <= monitor < len(self.desk.displays):
                raise ValueError("该显示器没有获准共享")
            if fps not in (5, 10, 20, 30) or quality not in (50, 78, 92):
                raise ValueError("不支持的画质或帧率")
            if monitor != self.desk.index:
                self.controls.reset()
                self.desk.select(monitor)
            self.fps, self.quality = fps, quality
            await self.info()
        elif kind == "offer":
            await self.stop_video()
            self.link = Link(self)
            try:
                answer = await self.link.accept(msg["sdp"])
                await self.ws.send_json({"state": "answer", "sdp": answer})
            except Exception as exc:
                await self.stop_video()
                raise ValueError("WebRTC 协商失败，请检查设备间的 UDP 连接") from exc
        elif kind == "snapshot":
            out = BytesIO()
            self.desk.image().save(out, "PNG")
            await self.ws.send_bytes(out.getvalue())
        elif kind == "clipboard":
            if not self.room.clipboard:
                raise ValueError("共享端没有开放剪贴板")
            if "text" in msg:
                text = msg["text"]
                if not self.control:
                    raise ValueError("只读会话不能写入剪贴板")
                if not isinstance(text, str) or len(text) > 8192:
                    raise ValueError("最多交换 8192 字符")
                if self.room.demo:
                    self.practice_clip = text
                else:
                    import pyperclip

                    pyperclip.copy(text)
                await self.ws.send_json({"state": "notice", "text": "已写入对方剪贴板"})
            else:
                if self.room.demo:
                    text = self.practice_clip
                else:
                    import pyperclip

                    text = pyperclip.paste()
                if len(text) > 8192:
                    raise ValueError("剪贴板超过 8192 字符")
                await self.ws.send_json({"state": "clipboard", "text": text})
        elif self.control:
            self.controls.event(msg)
            if self.room.demo and kind in ("key", "button", "text", "wheel"):
                await self.ws.send_json(
                    {
                        "state": "practice",
                        "clicks": self.desk.clicks,
                        "typed": self.desk.typed,
                        "scroll": self.desk.scroll,
                    }
                )

    async def run(self):
        frames = None
        try:
            await self.info(initial=True)
            self.local_panel()
            frames = asyncio.create_task(self.images())
            async for msg in self.ws:
                if msg.type == WSMsgType.BINARY and self.inbox and not self.paused:
                    if (
                        4 < len(msg.data) <= CHUNK + 4
                        and int.from_bytes(msg.data[:4], "big") == self.inbox.serial
                    ):
                        await self.inbox.advance(msg.data[4:])
                    continue
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    command = msg.json()
                    if isinstance(command, dict):
                        await self.handle(command)
                except (ValueError, KeyError, TypeError) as exc:
                    await self.ws.send_json({"state": "error", "text": str(exc)})
        finally:
            if self.inbox:
                self.inbox.clear()
            if self.files:
                self.files.token = ""
            if frames:
                frames.cancel()
            try:
                self.controls.reset()
                await self.stop_video()
            finally:
                self.desk.close()
                if frames:
                    with contextlib.suppress(asyncio.CancelledError):
                        await frames
