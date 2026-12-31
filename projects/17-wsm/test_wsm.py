import platform
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from demo import ENTRY, build, minimal_note
from macho import Image, Unsupported
from wsm import MacProcess, launch


def machine(*words, data=b""):
    blob = bytearray(minimal_note())
    code = struct.pack(f"<{len(words)}I", *words) + data
    blob[ENTRY:ENTRY + len(code)] = code
    return MacProcess(Image(bytes(blob)))


class Runtime(unittest.TestCase):
    def test_bundle_and_utf8(self):
        with tempfile.TemporaryDirectory() as temp:
            bundle = build(temp)
            self.assertEqual(launch(bundle).stdout.decode(), "纸条\n一份从 ARM64 程序送来的消息。\n")
            shown = []
            guest = launch(bundle, ["咖啡 ☕"], alert=lambda *a: shown.append(a) or 0)
            self.assertEqual((shown, guest.status, guest.stdout), ([("纸条", "咖啡 ☕")], 0, b""))
            cli = subprocess.check_output([sys.executable, "wsm.py", bundle, "visitor"])
            self.assertEqual(cli.decode(), "纸条\nvisitor\n")

    def test_fat_slice(self):
        app = minimal_note()
        fat = struct.pack(">II5I", 0xCAFEBABE, 1, 0x100000C, 0, 4096, len(app), 12)
        guest = MacProcess(Image(fat.ljust(4096, b"\0") + app))
        self.assertEqual(guest.run(["Note", "two"]), 0)
        self.assertEqual(guest.stdout.decode(), "纸条\ntwo\n")

    def test_bsd_write_and_exit(self):
        guest = machine(
            0xD2800020,     # mov x0,1
            0x100000E1,     # adr x1, .+28
            0xD2800062,     # mov x2,3
            0xD2800090,     # mov x16,4 (write)
            0xD4001001,     # svc #0x80
            0xD28000E0,     # mov x0,7
            0xD2800030,     # mov x16,1 (exit)
            0xD4001001,
            data=b"ok\n",
        )
        self.assertEqual(guest.run(["test"]), 7)
        self.assertEqual(guest.stdout, b"ok\n")

    def test_stdin_and_stderr(self):
        # Preserve the stack, read three bytes into a stack buffer, then write to fd 2.
        guest = machine(
            0xD10043FF, 0x910003E1, 0xD2800000, 0xD2800062,
            0xD2800070, 0xD4001001, 0xAA0003E2, 0xD2800040,
            0xD2800090, 0xD4001001, 0x910043FF, 0xD65F03C0,
        )
        guest.input = b"xyz#"
        self.assertEqual(guest.run(["read"]), 3)
        self.assertEqual(guest.stderr, b"xyz")
        self.assertEqual(guest.input, b"#")

    def test_limits_and_unsupported(self):
        with self.assertRaisesRegex(Unsupported, "200 万"):
            machine(0x14000000).run(["loop"])
        with self.assertRaisesRegex(Unsupported, "尚未实现导入函数"):
            MacProcess(Image(minimal_note()
                             .replace(b"_CFString", b"_XXString")))
        for blob in (b"truncated", bytes(64), minimal_note()[:999]):
            with self.assertRaises(Unsupported):
                Image(blob)

    @unittest.skipUnless(sys.platform == "win32", "Windows Tk desktop smoke test")
    def test_windows_host(self):
        from unittest.mock import patch
        import window
        original = window.tk.Tk

        def desktop():
            root = original()
            root.after(1000, root.destroy)
            return root

        with tempfile.TemporaryDirectory() as temp, patch.object(window.tk, "Tk", desktop), \
             patch.object(window.messagebox, "showinfo") as notice:
            self.assertEqual(window.show(launch, build(temp), ["Windows"], ""), 0)
            self.assertEqual(notice.call_args.kwargs["message"], "Windows")


@unittest.skipUnless(sys.platform == "darwin", "requires the Apple compiler and SDK")
class MacLinker(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        subprocess.run(["sh", "examples/build-mac.sh"], check=True)

    def test_clang_cli(self):
        for args, status, out in [([], 2, b"Pass a list of quantities.\n"),
                                  (["4", "-2", "31", "stop", "9"], 0, b"33 points\n")]:
            result = launch("build/basket", args)
            self.assertEqual((result.status, result.stdout), (status, out))
            if platform.machine() == "arm64":
                native = subprocess.run(["build/basket", *args], capture_output=True)
                self.assertEqual((result.status, result.stdout), (native.returncode, native.stdout))

    def test_clang_core_foundation(self):
        alerts = []
        result = launch("build/Note.app", ["Hello!"], alert=lambda *a: alerts.append(a) or 0)
        self.assertEqual(alerts, [("纸条", "Hello!")])
        self.assertEqual((result.status, result.stdout), (0, b"Delivered.\n"))


if __name__ == "__main__":
    unittest.main()
