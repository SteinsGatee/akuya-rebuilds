import asyncio
import base64
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase

from aiohttp import ClientSession
from aiohttp.test_utils import TestServer
from PIL import Image

from client import Desk, ansi, kitty, rpc
from share import Room, app_for


class Sharing(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        self.client = ClientSession()
        self.addAsyncCleanup(self.client.close)

    async def pair(self, control=True):
        room = Room(True, control, folder=self.folder, clipboard=True)
        server = TestServer(app_for(room))
        await server.start_server()
        self.addAsyncCleanup(server.close)
        device = await Desk(str(server.make_url("/"))).connect(self.client, room.code)
        self.addAsyncCleanup(device.close)
        return room, device

    async def test_authority(self):
        room, d = await self.pair()
        await d.point(0.5, 0.5, True)
        await d.snapshot()
        self.assertEqual(room.active.desk.clicks, 1)
        await room.active.local("v")
        await asyncio.wait_for(d.ack.wait(), 1)
        with self.assertRaises(ValueError):
            await d.point(0.25, 0.25, True)
        await d.ws.send_json({"kind": "button", "value": 0, "down": True})
        await d.snapshot()
        self.assertEqual(room.active.desk.clicks, 1)
        d.ack.clear()
        await room.active.local("p")
        await asyncio.wait_for(d.ack.wait(), 1)
        self.assertTrue(d.info["paused"])
        with self.assertRaises(ValueError):
            await d.snapshot()
        d.ack.clear()
        await room.active.local("p")
        await asyncio.wait_for(d.ack.wait(), 1)
        self.assertTrue((await d.snapshot()).startswith(b"\x89PNG"))

    async def test_folder_access(self):
        room, desk = await self.pair()
        url = desk.url + "/files"
        headers = {"Authorization": "Bearer " + desk.info["files"]}
        data = b"payload" * 140000
        async with self.client.get(url) as res:
            self.assertEqual(res.status, 403)
        for name, status in [
            ("../file", 400),
            ("C:\\config", 400),
            (".hidden", 400),
            ("/tmp/dir", 400),
            ("not-a-directory/test", 404),
        ]:
            async with self.client.put(
                url, headers=headers, params={"path": name}, data=b"abc"
            ) as res:
                self.assertEqual(res.status, status)
        (self.folder / "link").symlink_to(self.folder.parent)
        async with self.client.get(url, headers=headers, params={"path": "link"}) as res:
            self.assertEqual(res.status, 403)
        async with self.client.put(url, headers=headers, params={"path": "test"}, data=data) as res:
            self.assertEqual(res.status, 201)
        async with self.client.put(
            url, headers=headers, params={"path": "test"}, data=b"new"
        ) as res:
            self.assertEqual(res.status, 409)
        async with self.client.get(url, headers=headers, params={"path": "test"}) as res:
            self.assertEqual(await res.read(), data)
        await room.active.local("p")
        async with self.client.get(url, headers=headers) as res:
            self.assertEqual(res.status, 403)
        await desk.ws.close()
        await room.done.wait()
        async with self.client.get(url, headers=headers) as res:
            self.assertEqual(res.status, 403)

    async def test_partial_upload_revoked(self):
        room, desk = await self.pair()
        headers = {"Authorization": "Bearer " + desk.info["files"]}
        started = asyncio.Event()
        continue_send = asyncio.Event()

        async def pieces():
            yield b"first"
            started.set()
            await continue_send.wait()
            yield b"later"

        task = asyncio.ensure_future(
            self.client.put(desk.url + "/files?path=trial", headers=headers, data=pieces())
        )
        await started.wait()
        await room.active.local("p")
        continue_send.set()
        response = await asyncio.wait_for(task, 5)
        self.assertEqual(response.status, 403)
        await response.read()
        self.assertFalse(any(self.folder.iterdir()))

    async def test_multiple_desks(self):
        a, one = await self.pair()
        b, two = await self.pair(control=False)

        async def tool(name, inputs, **args):
            return (
                await rpc(
                    {"id": 52, "method": "tools/call", "params": {"name": name, "arguments": args}},
                    [one, two],
                    inputs,
                )
            )["result"]

        await tool("desk_screen", False, desk=2, screen=2)
        self.assertEqual(two.info["width"], 1280)
        self.assertEqual(one.info["width"], 1024)
        self.assertTrue((await tool("desk_click", False, desk=1, x=0.5, y=0.3))["isError"])
        self.assertTrue((await tool("desk_click", True, desk=2, x=0.5, y=0.3))["isError"])
        await tool("desk_click", True, desk=1, x=0.5, y=0.3)
        preview = await tool("desk_preview", False, desk=1)
        png = base64.b64decode(preview["content"][0]["data"])
        self.assertEqual(Image.open(BytesIO(png)).size, (1024, 640))
        self.assertEqual(a.active.desk.clicks, 1)
        self.assertEqual(b.active.desk.clicks, 0)
        self.assertTrue(ansi(png, 24)[0].startswith("\033[38;2;"))
        self.assertTrue(kitty(png).startswith("\033_Ga=T"))
