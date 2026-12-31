"""Run the generated x86-64 program on a non-x86 development machine."""
import argparse
from pathlib import Path
import struct
import sys

from unicorn import Uc, UC_ARCH_X86, UC_MODE_64, UC_HOOK_INSN
from unicorn.x86_const import (
    UC_X86_INS_SYSCALL, UC_X86_REG_RSP, UC_X86_REG_RAX,
    UC_X86_REG_RDI, UC_X86_REG_RSI, UC_X86_REG_RDX,
)

ELF = Path("build/forecast")


def run_elf(prefix):
    program = ELF.read_bytes()
    entry, = struct.unpack_from("<Q", program, 24)
    cpu = Uc(UC_ARCH_X86, UC_MODE_64)
    cpu.mem_map(0x400000, 0x20000)
    cpu.mem_write(0x400000, program)
    cpu.mem_map(0x600000, 0x10000)
    cpu.mem_write(0x60F000, struct.pack("<QQQQ", 2, 0x60F080, 0x60F100, 0))
    cpu.mem_write(0x60F100, prefix + b"\0")
    cpu.reg_write(UC_X86_REG_RSP, 0x60F000)
    out, status = bytearray(), []

    def syscall(machine, _):
        op = machine.reg_read(UC_X86_REG_RAX)
        if op == 1:  # write
            n = machine.reg_read(UC_X86_REG_RDX)
            out.extend(machine.mem_read(machine.reg_read(UC_X86_REG_RSI), n))
            machine.reg_write(UC_X86_REG_RAX, n)
        elif op == 60:  # exit
            status.append(machine.reg_read(UC_X86_REG_RDI))
            machine.emu_stop()
        else:
            raise AssertionError(f"unexpected syscall {op}")

    cpu.hook_add(UC_HOOK_INSN, syscall, None, 1, 0, UC_X86_INS_SYSCALL)
    cpu.emu_start(entry, 0, count=3_000_000)
    return status[0], bytes(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prefix", help="at most 31 characters from your corpus")
    args = parser.parse_args()
    if not ELF.exists():
        parser.error("run sh build.sh first")
    status, text = run_elf(args.prefix.encode("utf-8"))
    (sys.stderr if status else sys.stdout).buffer.write(text)
    sys.exit(status)
