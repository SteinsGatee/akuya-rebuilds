"""Run an ARM64 Mach-O through the adjacent CPU emulator and Darwin C bridge."""
import argparse
from pathlib import Path
import struct
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "17-wsm"))

from unicorn import UcError
from unicorn.arm64_const import UC_ARM64_REG_X0, UC_ARM64_REG_NZCV
from wsm import Image, MacProcess, Unsupported, executable

FRAME_SIZE = 1104
DATA = 80


class Guest(MacProcess):
    def __init__(self, image, bridge):
        self.bridge = bridge
        super().__init__(image)

    def handle_syscall(self, cpu, number):
        if number in (1, 3, 4):
            return super().handle_syscall(cpu, number)
        x = [cpu.reg_read(UC_ARM64_REG_X0 + i) for i in range(8)]
        frame = bytearray(FRAME_SIZE)
        cursor = 8
        outputs = []

        def bind(arg, size, read=True, write=True):
            nonlocal cursor
            if not x[arg] or not size:
                return
            if cursor + size > 1024:
                raise Unsupported("调用参数超过内核调用帧的容量")
            address = x[arg]
            if read:
                frame[DATA + cursor:DATA + cursor + size] = cpu.mem_read(address, size)
            if write:
                outputs.append((address, DATA + cursor, size))
            x[arg] = cursor
            cursor += (size + 7) & ~7

        if number == 202:  # sysctl
            length, = struct.unpack("<Q", cpu.mem_read(x[3], 8))
            bind(0, 8, write=False)
            bind(3, 8)
            bind(2, length)
        elif number == 116:
            bind(0, 16, read=False)
            bind(2, 8, read=False)
        elif number == -89:
            bind(0, 8, read=False)
        elif number == -16:
            bind(2, 4, read=False)
        elif number == -31:
            bind(0, max(x[2] if x[1] & 1 else 0, x[3] if x[1] & 2 else 0),
                 write=bool(x[1] & 2))
        struct.pack_into("<8Qq", frame, 0, *x, number)
        self.bridge.stdin.write(frame)
        self.bridge.stdin.flush()
        reply = self.bridge.stdout.read(FRAME_SIZE)
        if len(reply) != FRAME_SIZE:
            raise Unsupported("Darwin 调用进程未返回完整帧")
        value, = struct.unpack_from("<Q", reply)
        carry, = struct.unpack_from("<I", reply, 72)
        if not carry and (number >= 0 or value == 0):
            for address, start, n in outputs:
                cpu.mem_write(address, reply[start:start + n])
        flags = cpu.reg_read(UC_ARM64_REG_NZCV) & ~(1 << 29)
        cpu.reg_write(UC_ARM64_REG_NZCV, flags | carry << 29)
        cpu.reg_write(UC_ARM64_REG_X0, value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", action="store_true", help="在 Linux 中使用内核模块处理调用")
    parser.add_argument("program", type=Path)
    args = parser.parse_args()
    command = [HERE / "client", *(["--device"] if args.device else []), "frames"]
    try:
        binary = executable(args.program)
        image = Image(binary.read_bytes())
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as bridge:
            guest = Guest(image, bridge)
            code = guest.run([binary.name])
            sys.stdout.buffer.write(guest.stdout)
            sys.stderr.buffer.write(guest.stderr)
        return code or bridge.returncode
    except (ValueError, OSError, UcError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    sys.exit(main())
