from io import BytesIO

from aiohttp import WSMsgType, WSServerHandshakeError
from aiohttp.test_utils import AioHTTPTestCase
from PIL import Image

from desktop import Controls, Practice
from share import Room, app_for


class ShareTests(AioHTTPTestCase):
    async def get_application(self):
        self.room = Room(True, False)
        return app_for(self.room)

    async def connect(self, code, origin=None):
        ws = await self.client.ws_connect(
            "/desk", origin=origin or str(self.client.make_url("/")).rstrip("/")
        )
        await ws.send_str(code)
        return ws

    async def test_foreign_site(self):
        with self.assertRaises(WSServerHandshakeError):
            await self.connect(self.room.code, "https://not-the-host.invalid")

    async def test_wrong_code_and_host_refusal(self):
        ws = await self.connect("not the code")
        self.assertEqual((await ws.receive()).data, 4001)

        async def no(_):
            return False

        self.room.approve = no
        ws = await self.connect(self.room.code)
        self.assertEqual((await ws.receive_json())["state"], "pending")
        self.assertEqual((await ws.receive()).data, 4002)
        self.assertFalse(self.room.done.is_set())

    async def test_read_only_and_exclusive(self):
        token = self.room.code
        ws = await self.connect(token)
        await ws.receive_json()
        self.assertFalse((await ws.receive_json())["control"])
        first = await ws.receive_bytes()
        self.assertEqual(Image.open(BytesIO(first)).size, (1024, 640))
        other = await self.connect(token)
        self.assertEqual((await other.receive()).data, 4001)
        await ws.send_json(dict(kind="move", x=1, y=0))
        await ws.send_json(dict(kind="key", value="X", down=True))
        for _ in range(3):
            self.assertEqual(await ws.receive_bytes(), first)
        await ws.close()
        again = await self.connect(token)
        self.assertEqual((await again.receive()).data, 4001)

    async def test_controls_change_screen(self):
        self.room.control = True
        ws = await self.connect(self.room.code)
        await ws.receive_json()
        self.assertTrue((await ws.receive_json())["control"])
        first = await ws.receive_bytes()
        await ws.send_json(dict(kind="move", x=1, y=0))
        frame = await ws.receive()
        while frame.type == WSMsgType.TEXT:
            frame = await ws.receive()
        self.assertNotEqual(first, frame.data)
        await ws.close()

    def test_release_and_bounds(self):
        d = Practice()
        ctrl = Controls(d)
        ctrl.event(dict(kind="move", x=1, y=0))
        ctrl.event(dict(kind="move", x=-1, y=0))
        self.assertEqual(d.xy, (1023, 0))
        ctrl.event(dict(kind="button", value=0, down=True))
        ctrl.event(dict(kind="button", value=0, down=True))
        ctrl.event(dict(kind="key", value="Alt", down=True))
        ctrl.event(dict(kind="key", value="not-a-key", down=True))
        self.assertEqual(d.clicks, 1)
        self.assertEqual(len(d.pressed), 2)
        ctrl.reset()
        self.assertFalse(d.pressed)
