"""Test the exact freestanding payload, and cold-boot it when QEMU is present."""
import shutil
import struct
import tempfile
import unittest
from pathlib import Path

from unicorn import Uc, UC_ARCH_X86, UC_HOOK_INSN, UC_MODE_64
from unicorn.x86_const import UC_X86_INS_OUT, UC_X86_REG_RDI, UC_X86_REG_RSP

from bare import EFI, FIRMWARE, KERNEL, VARIABLES, boot, compare, report
from gguf import GGUF, Tokenizer
from tinygg import train


def payload(data, ids, count):
    """Enter the 64-bit guest directly for tests on non-x86 development hosts."""
    image = KERNEL.read_bytes()
    magic, flags, checksum, _, load, end, _, entry = struct.unpack_from("<8I", image)
    assert magic == 0x1BADB002 and (magic+flags+checksum) % (1 << 32) == 0
    assert load == 0x100000 and end == load+len(image) and entry == load+32
    machine = Uc(UC_ARCH_X86, UC_MODE_64)
    machine.mem_map(0, 16 << 20)
    machine.mem_write(load, image)
    machine.mem_write(0x9000, struct.pack("<7I", 13, 640, 15*1024, 0, 0x10000, 1, 0x11000))
    command = "guest ids=" + ",".join(map(str, ids)) + f" count={count}\0"
    machine.mem_write(0x10000, command.encode())
    machine.mem_write(0x11000, struct.pack("<4I", 0x200000, 0x200000+len(data), 0, 0))
    machine.mem_write(0x200000, data)
    machine.reg_write(UC_X86_REG_RDI, 0x9000)
    machine.reg_write(UC_X86_REG_RSP, 0x80000-8)
    console, exits = bytearray(), []

    def record(cpu, port, _, value, user_data):
        if port == 0xE9:
            console.append(value)
        if port == 0xF4:
            exits.append(value)
            cpu.emu_stop()

    machine.hook_add(UC_HOOK_INSN, record, None, 1, 0, UC_X86_INS_OUT)
    machine.emu_start(0x101000, 0, timeout=30_000_000)
    return bytes(console), exits


class Multiboot(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = {
            "qwen2": Path("build/qwen2.gguf"),
            "qwen3": Path("build/qwen3.gguf"),
        }

    def verify(self, model, prefix, expected, cold, uefi=False):
        tok = Tokenizer(model.meta)
        ids = tok.encode(prefix)
        # Leave room past the first EOS so a decoder ignoring it fails.
        n = len(expected.encode()) + 3
        if cold:
            result = boot(model, ids, n, uefi)
        else:
            log, exits = payload(model.path.read_bytes(), ids, n)
            self.assertEqual(exits, [16])
            result = report(log)
        self.assertIn("GGUF "+model.arch, result.log)
        self.assertIn("Q4_K Q6_K" if model.arch == "qwen2" else "Q8_0", result.log)
        self.assertEqual(result.ids, [*tok.encode(expected), 256])
        self.assertEqual(result.text, expected.encode())
        diff = compare(model, ids, n, result)
        self.assertLess(diff, 1e-5, msg=result.log)
        mode = "UEFI" if uefi else "Multiboot" if cold else "payload"
        print(f"{model.arch} {mode} {prefix!r} -> {expected!r}; "
              f"{len(result.ids)} tokens match, max logit delta {diff:.6g}")

    def test_same_code_two_formats(self):
        self.verify(GGUF(self.files["qwen2"]), "moon", "light", False)
        self.verify(GGUF(self.files["qwen3"]), "春", "天", False)

    def test_changed_weights_change_the_result(self):
        with tempfile.TemporaryDirectory() as tmp:
            altered = Path(tmp)/"another model.gguf"
            train(altered, "qwen3", [("moon", "stone"), ("sun", "beam")])
            self.verify(GGUF(altered), "moon", "stone", False)

    def test_bad_module(self):
        for data in (b"not a model", self.files["qwen2"].read_bytes()[:420],
                     self.files["qwen3"].read_bytes()[:-5000]):
            log, exits = payload(data, [42], 3)
            self.assertIn(b"ERROR ", log)
            self.assertEqual(exits, [17])

    @unittest.skipUnless(shutil.which("qemu-system-x86_64"), "requires QEMU for Multiboot")
    def test_cold_boot(self):
        self.verify(GGUF(self.files["qwen2"]), "sea", "shell", True)
        self.verify(GGUF(self.files["qwen3"]), "rain", "bow", True)

    @unittest.skipUnless(shutil.which("qemu-system-x86_64") and EFI.exists() and
                         FIRMWARE.is_file() and VARIABLES.is_file(), "requires OVMF and BOOTX64.EFI")
    def test_uefi_boot(self):
        self.verify(GGUF(self.files["qwen2"]), "moon", "light", True, uefi=True)
        self.verify(GGUF(self.files["qwen3"]), "春", "天", True, uefi=True)
