"""Only private test surfaces. Do not enumerate or capture the host desktop."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from bridge import Channel, command, fit, normalized


class Transport(unittest.TestCase):
    def test_single_surface(self):
        with Channel(command(None, sample=True)) as peer:
            apps = peer.request("list")[0]["apps"]
            self.assertEqual([app["id"] for app in apps], ["counter"])
            self.assertTrue(peer.request("open", id="counter")[0]["control"])
            original, before = peer.request("frame")
            self.assertEqual(original["count"], 0)
            self.assertIsNotNone(before)
            label = "Seat 12"
            events = [{"type":"down", "x":.7, "y":.8}, {"type":"up", "x":.7, "y":.8},
                      {"type":"key", "key":"Return"}, {"type":"wheel", "amount":3},
                      {"type":"text", "text":label}, {"type":"copy"}]
            reply, after = peer.request("frame", events=events)
            self.assertEqual(reply["count"], 5)
            self.assertEqual(reply["selection"], label)
            self.assertNotEqual(before.tobytes(), after.tobytes())
            self.assertIsNone(peer.request("frame")[1])
            last, _ = peer.request("frame", events=[{"type":"down","x":.3,"y":.8}])
            self.assertEqual(last["count"], 4)

    def test_allowlist(self):
        with Channel(command(None, sample=True)) as peer:
            with self.assertRaises(RuntimeError):
                peer.request("open", id="unlisted")
        with self.assertRaises(ValueError):
            command("-v", False)
        self.assertEqual(command("work-mac", False)[-2:], ["work-mac", ".local/bin/seat-host"])
        self.assertIn("-oStrictHostKeyChecking=yes", command("work-mac", False))
        self.assertIn("-oBatchMode=yes", command("work-mac", False))

    def test_letterbox_and_drag(self):
        rect = fit(800, 400, 600, 600)
        self.assertEqual(rect, (0, 150, 600, 300))
        self.assertIsNone(normalized(rect, 100, 149))
        self.assertEqual(normalized(rect, -1, 600, clamp=True), {"x": 0, "y": 1})
        self.assertEqual(normalized(rect, 599, 449), {"x": 1, "y": 1})


@unittest.skipUnless(sys.platform=="win32" or os.environ.get("SEAT_GUI_TEST")=="1",
                     "run with Tk and SEAT_GUI_TEST=1 to exercise the window")
class Window(unittest.TestCase):
    def test_pointer_and_image(self):
        import tkinter as tk
        import desktop
        root = tk.Tk()
        root.withdraw()
        app = argparse.Namespace(host=None, sample=True, app="counter")
        peer = Channel(command(None, True))
        with patch("desktop.messagebox.showerror") as error:
            ui = desktop.Desktop(root,peer,app)
            try:
                def until(predicate):
                    deadline = time.monotonic()+10
                    while not predicate():
                        root.update()
                        if error.called or time.monotonic()>deadline:
                            self.fail(str(error.call_args) if error.called else "no frame received")
                        time.sleep(.01)
                until(lambda: ui.frame is not None)
                before = ui.frame.tobytes()
                ui.events.extend([{"type":"down","x":0.71,"y":0.83},
                                  {"type":"up","x":0.71,"y":0.83}])
                until(lambda: before != ui.frame.tobytes())
                self.assertTrue(ui.canvas.itemcget(ui.surface,"image"))
            finally:
                ui.close()

    @unittest.skipUnless(sys.platform=="win32", "Windows shortcut integration")
    def test_link_in_temporary_directory(self):
        import desktop
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "Sample.lnk"
            desktop.shortcut(path, ["--sample", "--app", "counter"])
            self.assertTrue(path.exists())
            args = subprocess.check_output(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                 "(New-Object -ComObject WScript.Shell).CreateShortcut($env:SEAT_DEST).Arguments"],
                env=dict(os.environ, SEAT_DEST=str(path)))
            self.assertIn(b"--sample --app counter", args)


if __name__ == "__main__":
    unittest.main()
