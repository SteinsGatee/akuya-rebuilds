"""Synthetic devices and disposable inboxes only. Never capture an actual desktop."""

import asyncio
import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiohttp import ClientSession
from aiohttp.test_utils import TestServer
from PIL import Image

from client import Desk
from delivery import CHUNK, LIMIT, manifest
from share import Room, app_for
from terminal_view import View, actions, sixel


def decode_sixel(encoded):
    """Independent reader for the RGB subset emitted by the viewer."""
    header = re.match(r'\x1bP0;1;0q"1;1;(\d+);(\d+)', encoded)
    if not header or not encoded.endswith("\x1b\\"):
        raise ValueError("missing DEC envelope")
    w, h = map(int, header.groups())
    colors = {}
    out = Image.new("RGB", (w, h))
    payload = encoded[header.end() : -2]
    definition = re.compile(r"#(\d+);2;(\d+);(\d+);(\d+)")
    while match := definition.match(payload):
        index, *levels = map(int, match.groups())
        colors[index] = tuple(round(c * 255 / 100) for c in levels)
        payload = payload[match.end() :]
    for band, rows in enumerate(payload.split("-")):
        for commands in rows.split("$"):
            register = re.match(r"#(\d+)", commands)
            color = colors[int(register.group(1))]
            x = 0
            for count, symbol in re.findall(r"(?:!(\d+))?([?-~])", commands[register.end() :]):
                for _ in range(int(count or 1)):
                    for bit in range(6):
                        if (ord(symbol) - 63) & (1 << bit):
                            out.putpixel((x, band * 6 + bit), color)
                    x += 1
    return out


class Terminal(unittest.TestCase):
    def test_palette_runs_and_partial_six(self):
        pic = Image.new("RGB", (20, 13), "red")
        for i in range(12):
            pic.putpixel((i, i), (0, 255, 0))
        pic.putpixel((19, 12), (0, 0, 255))
        packed = sixel(pic)
        self.assertIn("!", packed)
        self.assertEqual(decode_sixel(packed).tobytes(), pic.tobytes())

    def test_zoom_pan_and_reset(self):
        frame = Image.new("RGB", (100, 60))
        view = View()
        actions("++\x1b[C\x1b[B", view, 80, 40)
        self.assertGreater(view.x, 0.5)
        self.assertGreater(view.y, 0.5)
        self.assertEqual(view.crop(frame).size, (64, 38))
        actions("f", view, 80, 40)
        self.assertEqual(view.crop(frame).size, (100, 60))
        actions("\x1b[<64;9;6M", view, 80, 40)
        self.assertLess(view.x, 0.5)
        self.assertLess(view.y, 0.5)
        actions("a" * 20 + "w" * 20, view, 80, 40)
        self.assertEqual((view.x, view.y), (0.4, 0.4))
        self.assertEqual(actions("q", view, 80, 40), "q")


class InboxTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.http = ClientSession()
        self.addAsyncCleanup(self.http.close)
        self.files = [{"name": "packet.bin", "size": CHUNK + 11}, {"name": "末尾.txt", "size": 1}]

    async def host(self, inbox=True, kind="gallery"):
        room = Room(True, False, inbox=self.folder if inbox else None)
        server = TestServer(app_for(room))
        await server.start_server()
        self.addAsyncCleanup(server.close)
        url = str(server.make_url("/")).rstrip("/")
        with (
            patch("session.Session.local_panel"),
            patch("share.sys.stdin.readline", return_value="YES\n"),
        ):
            desk = await Desk(url).connect(self.http, room.code, kind)
        self.addAsyncCleanup(desk.close)
        return room, desk

    async def ack(self, desk, expected):
        value = await asyncio.wait_for(desk.receipts.get(), 2)
        self.assertEqual(value["phase"], expected)
        return value

    async def offer(self, desk, serial=1):
        await desk.ws.send_json({"kind": "delivery-offer", "id": serial, "files": self.files})

    async def test_only_explicit_practice_gallery(self):
        with self.assertRaises(ValueError):
            Room(False, False, inbox=self.folder)
        for inbox, kind in ((False, "gallery"), (True, "agent"), (True, "terminal")):
            _, desk = await self.host(inbox, kind)
            self.assertFalse(desk.available_inbox)
            await self.offer(desk)
            await self.ack(desk, "failed")
            self.assertFalse(any(self.folder.iterdir()))

    async def test_host_denies_pairing(self):
        room = Room(True, False, inbox=self.folder)
        server = TestServer(app_for(room))
        await server.start_server()
        self.addAsyncCleanup(server.close)
        with patch("share.sys.stdin.readline", return_value="no\n"), self.assertRaises(ValueError):
            await Desk(str(server.make_url("/"))).connect(self.http, room.code, "gallery")
        self.assertIsNone(room.active)
        self.assertFalse(any(self.folder.iterdir()))

    async def test_no_write_without_host_answer(self):
        room, desk = await self.host()
        await self.offer(desk)
        await self.ack(desk, "waiting")
        await desk.ws.send_bytes((1).to_bytes(4, "big") + b"unapproved")
        await desk.snapshot()
        await room.active.local("y 77")
        self.assertFalse(any(self.folder.iterdir()))
        await room.active.local("n 1")
        await self.ack(desk, "rejected")
        await room.active.local("y 1")
        self.assertFalse(any(self.folder.iterdir()))

    async def test_revoke_active_transfer(self):
        room, desk = await self.host()
        for serial, command, phase in ((1, "n 1", "rejected"), (2, "p", "cancelled")):
            await self.offer(desk, serial)
            await self.ack(desk, "waiting")
            await room.active.local(f"y {serial}")
            await self.ack(desk, "accepted")
            await desk.ws.send_bytes(serial.to_bytes(4, "big") + b"x" * CHUNK)
            state = await self.ack(desk, "sending")
            self.assertEqual(state["received"], CHUNK)
            self.assertTrue(all(f.name.startswith(".receiving-") for f in self.folder.iterdir()))
            await room.active.local(command)
            await self.ack(desk, phase)
            self.assertFalse(any(self.folder.iterdir()))

    async def test_partial_disconnect_cleans_staging(self):
        room, desk = await self.host()
        await self.offer(desk)
        await self.ack(desk, "waiting")
        await room.active.local("y 1")
        await self.ack(desk, "accepted")
        await desk.ws.send_bytes((1).to_bytes(4, "big") + b"partial")
        await self.ack(desk, "sending")
        await desk.ws.close()
        await asyncio.wait_for(room.done.wait(), 2)
        self.assertFalse(any(self.folder.iterdir()))

    async def test_invalid_names_duplicate_and_limits(self):
        for name in (".hidden", "../invalid", "C:\\dir\\file", "one/two", "a\nb", "a\x1b[1mb"):
            with self.assertRaises(ValueError):
                manifest([{"name": name, "size": 1}])
        with self.assertRaises(ValueError):
            manifest([{"name": "A.txt", "size": 1}, {"name": "a.TXT", "size": 2}])
        with self.assertRaises(ValueError):
            manifest([{"name": "large.bin", "size": LIMIT + 1}])

    @unittest.skipIf(os.name == "nt", "Pseudo-terminal fixture requires POSIX")
    async def test_terminal_keys_in_disposable_pty(self):
        import pty

        room = Room(True, False)
        server = TestServer(app_for(room))
        await server.start_server()
        self.addAsyncCleanup(server.close)
        master, slave = pty.openpty()
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "client.py",
            "sixel",
            str(server.make_url("/")),
            "--live",
            "--columns",
            "28",
            env={**os.environ, "PAIRDESK_CODE_1": room.code},
            stdin=slave,
            stdout=slave,
            stderr=asyncio.subprocess.PIPE,
        )
        loop = asyncio.get_running_loop()
        data = bytearray()
        ready = asyncio.Event()

        def received():
            block = os.read(master, 16384)
            data.extend(block)
            ready.set()

        loop.add_reader(master, received)

        async def wait_for(needle):
            while needle not in data:
                ready.clear()
                await asyncio.wait_for(ready.wait(), 6)

        try:
            await wait_for(b"\033P0;1;0q")
            os.write(master, b"+")
            await wait_for(b"1.25")
            os.write(master, b"\033[Df")
            os.write(master, b"q")
            await asyncio.wait_for(proc.wait(), 7)
            self.assertEqual(proc.returncode, 0)
            self.assertIn(b"\033[?1049l", data)
        finally:
            loop.remove_reader(master)
            os.close(master)
            os.close(slave)
            if proc.returncode is None:
                proc.kill()
                await proc.wait()

    async def test_real_sixel_cli_against_practice_server(self):
        room = Room(True, False)
        server = TestServer(app_for(room))
        await server.start_server()
        self.addAsyncCleanup(server.close)
        proc = await asyncio.create_subprocess_exec(
            sys.executable,
            "client.py",
            "sixel",
            str(server.make_url("/")),
            env={**os.environ, "PAIRDESK_CODE_1": room.code},
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), 15)
        self.assertEqual(proc.returncode, 0, stderr.decode())
        image = decode_sixel(stdout.decode("ascii").strip())
        self.assertEqual(image.size, (1024, 640))
        self.assertGreater(len(image.getcolors()), 4)


if __name__ == "__main__":
    unittest.main()
