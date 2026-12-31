"""Boot the built disk and drive a virtual PC keyboard through QMP."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest

QEMU = shutil.which("qemu-system-x86_64")
BANNER = b"Type within 5s, Enter to run. Default: sky\r\n"


def keyboard(keys):
    events = []
    for key in keys:
        for down in (True, False):
            events.append({"type": "key", "data": {
                "down": down, "key": {"type": "qcode", "data": key}}})
    return b'{"execute":"qmp_capabilities"}\n' + json.dumps(
        {"execute": "input-send-event", "arguments": {"events": events}}
    ).encode() + b"\n"


@unittest.skipUnless(QEMU, "install qemu-system-x86 for a full firmware boot")
class Firmware(unittest.TestCase):
    def boot(self, keys=()):
        with tempfile.TemporaryDirectory() as directory:
            debug = Path(directory) / "console"
            command = [QEMU, "-accel", "tcg", "-display", "none", "-no-reboot",
                       "-nodefaults", "-device", "VGA", "-qmp", "stdio",
                       "-drive", "file=build/forecast.img,format=raw,if=ide,snapshot=on",
                       "-debugcon", f"file:{debug}",
                       "-device", "isa-debug-exit,iobase=0xf4,iosize=1"]
            with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as vm:
                try:
                    if keys:
                        deadline = time.monotonic() + 12
                        while not debug.exists() or BANNER not in debug.read_bytes():
                            if vm.poll() is not None or time.monotonic() > deadline:
                                self.fail("BIOS did not display its input prompt")
                            time.sleep(0.01)
                    log, _ = vm.communicate(keyboard(keys) if keys else None, timeout=20)
                    self.assertNotIn(b'"error":', log)
                    self.assertEqual(vm.returncode, 33)
                    return debug.read_bytes()
                finally:
                    if vm.poll() is None:
                        vm.kill()

    def test_firmware_boot(self):
        self.assertEqual(self.boot(), BANNER + b"\r\nsky carries a red kite\n")

    def test_keyboard_edit(self):
        # 'z' is absent from the trained alphabet. Erase 'u' and type 'a'.
        result = self.boot(["z", "s", "e", "u", "backspace", "a", "ret"])
        self.assertEqual(result, BANNER + b"seu\b \ba\r\nsea carries a blue boat\n")
