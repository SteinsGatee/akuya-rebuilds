import platform
import shutil
import subprocess
import unittest
from pathlib import Path

import numpy as np
from unicorn import Uc, UC_ARCH_X86, UC_MODE_64, UC_HOOK_INSN
from unicorn.x86_const import UC_X86_INS_OUT

from emulate import run_elf
from train import generate, model, read_lines, loss_and_gradient

ELF = Path("build/forecast")
IMAGE = Path("build/forecast.img")
QEMU = shutil.which("qemu-system-x86_64")


def read_weights(vocab):
    p = model(len(vocab))
    raw = np.fromfile("build/weights.bin", dtype="<f4")
    for k, param in p.items():
        view = param if k in ("embed", "pos") else param.T
        view[...] = raw[:param.size].reshape(view.shape)
        raw = raw[param.size:]
    assert not raw.size
    return p


class Decoder(unittest.TestCase):
    def test_derivatives(self):
        # A central difference catches broken gradient routing through attention.
        p = {k: a.astype("d") for k, a in model(5).items()}
        x = np.array([[0, 1, 2], [0, 2, 3]])
        labels = np.array([[1, 2, 0], [2, 3, 0]])
        mask = np.ones_like(x, dtype=bool)
        _, grads = loss_and_gradient(p, x, labels, mask)
        for k, tensor in p.items():
            i = np.unravel_index(np.abs(grads[k]).argmax(), tensor.shape)
            old, eps = tensor[i], 1e-6
            tensor[i] = old + eps
            plus, _ = loss_and_gradient(p, x, labels, mask)
            tensor[i] = old - eps
            minus, _ = loss_and_gradient(p, x, labels, mask)
            tensor[i] = old
            self.assertAlmostEqual((plus - minus) / (2 * eps), grads[k][i], delta=1e-7, msg=k)

    def test_native_code_and_cache(self):
        lines, vocab = read_lines(Path("corpus.txt"))
        p = read_weights(vocab)
        for line in lines:
            prefix = line.split(b" ")[0]
            expected = generate(p, vocab, prefix)
            self.assertEqual(expected, line)
            self.assertEqual(run_elf(prefix), (0, expected + b"\n"))
        for prefix in (b"sky fills", b"night carries", b"red fox", b"s" * 31):
            self.assertEqual(run_elf(prefix), (0, generate(p, vocab, prefix) + b"\n"))
        for invalid in (b"?", b"a" * 32):
            self.assertEqual(run_elf(invalid)[0], 2)

    def test_bios_payload(self):
        image = IMAGE.read_bytes()
        self.assertEqual(image[510:512], b"\x55\xaa")
        self.assertEqual(len(image), 65 * 512)
        cpu = Uc(UC_ARCH_X86, UC_MODE_64)
        cpu.mem_map(0, 0x100000)
        cpu.mem_write(0x7C00, image)
        out = bytearray()

        def port(machine, number, size, value, _):
            if number == 0xE9:
                out.append(value)
            if number == 0xF4:
                machine.emu_stop()

        # QEMU covers the real-mode BIOS and mode transition. Here we enter at
        # the first 64-bit stack setup after loading the segment selectors.
        instruction = b"\xbc\x00\x70\x00\x00"
        entry = 0x7C00 + image.index(instruction, 512, 544)
        cpu.hook_add(UC_HOOK_INSN, port, None, 1, 0, UC_X86_INS_OUT)
        cpu.emu_start(entry, 0, count=3_000_000)
        self.assertEqual(out, b"sky carries a red kite\n")
        self.assertEqual(cpu.mem_read(0xB8000, 2 * len(out))[::2], out)

    @unittest.skipUnless(platform.system() == "Linux" and platform.machine() == "x86_64",
                         "native ELF requires Linux x86-64")
    def test_linux(self):
        self.assertEqual(subprocess.check_output([ELF, "sea"]), b"sea carries a blue boat\n")

    @unittest.skipUnless(QEMU, "install qemu-system-x86 for a full firmware boot")
    def test_firmware_boot(self):
        run = subprocess.run([QEMU, "-accel", "tcg", "-display", "none",
                              "-no-reboot", "-nodefaults", "-device", "VGA",
                              "-drive", f"file={IMAGE},format=raw,if=ide,snapshot=on",
                              "-debugcon", "stdio", "-device", "isa-debug-exit,iobase=0xf4,iosize=1"],
                             stdout=subprocess.PIPE, timeout=20)
        self.assertEqual(run.returncode, 33)
        self.assertEqual(run.stdout, b"sky carries a red kite\n")
