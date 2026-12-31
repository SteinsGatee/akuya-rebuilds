"""Local multi-desk viewer. Its target list is fixed at launch by the operator."""

import asyncio
import contextlib
import secrets
from io import BytesIO
from pathlib import Path

from aiohttp import WSMsgType, web
from PIL import Image

DIST = Path(__file__).resolve().parent / "dist"


def thumbnail(data):
    frame = Image.open(BytesIO(data))
    frame.thumbnail((680, 450))
    output = BytesIO()
    frame.save(output, "JPEG", quality=78)
    return output.getvalue()


class Wall:
    def __init__(self, desks, allow_clicks):
        self.desks = desks
        self.enabled = allow_clicks
        self.token = secrets.token_urlsafe(16)
        self.done = asyncio.Event()
        self.focus = None

    def devices(self):
        return [
            dict(
                number=i + 1,
                display=d.info["screen"] + 1,
                displays=d.info["displays"],
                name=d.url,
                paused=d.info["paused"],
                closed=d.closed,
                control=self.enabled and d.info["control"] and not d.closed,
            )
            for i, d in enumerate(self.desks)
        ]

    async def stream(self, ws):
        previous = None
        try:
            while not ws.closed:
                views = self.devices()
                if views != previous:
                    await ws.send_json({"state": "devices", "records": views})
                    previous = views
                for i, desk in enumerate(self.desks):
                    if not desk.frame or desk.closed or desk.info["paused"]:
                        continue
                    if self.focus is not None and i != self.focus:
                        continue
                    data = desk.frame if self.focus is not None else thumbnail(desk.frame)
                    await ws.send_bytes(i.to_bytes(2, "big") + data)
                if all(d.closed for d in self.desks):
                    await ws.close()
                    break
                await asyncio.sleep(0.1 if self.focus is not None else 0.32)
        except ConnectionResetError:
            return

    async def handle(self, request):
        if request.headers.get("Origin") != "http://" + request.host:
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse(compress=False, max_msg_size=2048, heartbeat=15)
        await ws.prepare(request)
        try:
            code = await ws.receive_str(timeout=20)
        except (TimeoutError, TypeError):
            await ws.close()
            return ws
        if not self.token or not secrets.compare_digest(code.encode(), self.token.encode()):
            await ws.close(code=4001)
            return ws
        self.token = None
        writer = asyncio.create_task(self.stream(ws))
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    data = msg.json()
                    kind = data["kind"]
                    if kind == "overview":
                        self.focus = None
                        continue
                    index = data["desk"]
                    if type(index) is not int or not 0 <= index < len(self.desks):
                        raise ValueError("未知设备")
                    desk = self.desks[index]
                    if kind == "focus":
                        self.focus = index
                    if kind == "screen":
                        await desk.select(data["screen"])
                    if kind == "click" and self.enabled and self.focus == index:
                        await desk.point(data["x"], data["y"], True)
                except (KeyError, TypeError, ValueError, TimeoutError, ConnectionError) as exc:
                    await ws.send_json({"state": "error", "text": str(exc)})
        finally:
            writer.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await writer
            self.done.set()
        return ws


async def run_wall(desks, allow_clicks):
    wall = Wall(desks, allow_clicks)
    app = web.Application()

    async def page(request):
        return web.FileResponse(
            DIST / "index.html",
            headers={
                "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; frame-ancestors 'none'",
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
            },
        )

    app.router.add_get("/", page)
    app.router.add_get("/wall", wall.handle)
    app.router.add_static("/assets/", DIST / "assets")
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=2)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", 0).start()
    print(f"http://127.0.0.1:{runner.addresses[0][1]}/#wall", flush=True)
    print("一次性查看码", wall.token, flush=True)
    try:
        await wall.done.wait()
    finally:
        await runner.cleanup()
