"""Local multi-desk viewer. Its target list is fixed at launch by the operator."""

import asyncio
import contextlib
import secrets
from io import BytesIO
from pathlib import Path

from aiohttp import WSMsgType, web
from PIL import Image

from delivery import Delivery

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
        self.visible = set(range(len(desks)))
        self.delivery = None
        self.serial = 0

    def devices(self):
        return [
            dict(
                number=i + 1,
                display=d.info["screen"] + 1,
                displays=d.info["displays"],
                name=d.url,
                paused=d.info["paused"],
                closed=d.closed,
                control=self.enabled
                and d.info["control"]
                and not d.closed
                and not d.info["paused"],
                inbox=d.available_inbox,
            )
            for i, d in enumerate(self.desks)
        ]

    async def apply_visibility(self):
        for i, desk in enumerate(self.desks):
            if desk.closed:
                continue
            mode = (
                "focused"
                if i == self.focus
                else "overview"
                if self.focus is None and i in self.visible
                else "hidden"
            )
            with contextlib.suppress(ConnectionError):
                await desk.ws.send_json({"kind": "wall-view", "mode": mode})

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
                    if self.focus is None and i not in self.visible:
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
        ws = web.WebSocketResponse(compress=False, max_msg_size=128 * 1024, heartbeat=15)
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
                try:
                    if msg.type == WSMsgType.BINARY:
                        if self.delivery and int.from_bytes(msg.data[:4], "big") == self.serial:
                            await self.delivery.collect(msg.data[4:])
                        continue
                    if msg.type != WSMsgType.TEXT:
                        continue
                    data = msg.json()
                    kind = data["kind"]
                    if kind in ("visible", "deliver"):
                        indices = data["desks"]
                        if not isinstance(indices, list) or not all(
                            type(i) is int and 0 <= i < len(self.desks) for i in indices
                        ):
                            raise ValueError("选择的设备无效")
                        if kind == "visible":
                            self.visible = set(indices)
                            await self.apply_visibility()
                            continue
                        if not indices:
                            raise ValueError("请勾选收件主机")
                        if self.delivery and not self.delivery.finished:
                            raise ValueError("请先处理上一批文件")
                        self.serial += 1
                        self.delivery = Delivery(
                            self.serial, data["files"], {i: self.desks[i] for i in indices}, ws
                        )
                        await self.delivery.collect()
                        continue
                    if kind == "cancel" and self.delivery:
                        if data.get("id") == self.serial:
                            if self.delivery.tasks:
                                await self.delivery.cancel(data["desk"])
                            else:
                                await self.delivery.close()
                                await ws.send_json({"state": "withdrawn"})
                        continue
                    if kind == "overview":
                        self.focus = None
                        await self.apply_visibility()
                        continue
                    index = data["desk"]
                    if type(index) is not int or not 0 <= index < len(self.desks):
                        raise ValueError("未知设备")
                    desk = self.desks[index]
                    if kind == "focus":
                        self.focus = index
                        await self.apply_visibility()
                    if kind == "screen":
                        await desk.select(data["screen"])
                    if kind == "click" and self.enabled and self.focus == index:
                        await desk.point(data["x"], data["y"], True)
                except (KeyError, TypeError, ValueError, TimeoutError, ConnectionError) as exc:
                    await ws.send_json({"state": "error", "text": str(exc)})
        finally:
            if self.delivery:
                await self.delivery.close()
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
