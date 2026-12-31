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

CLIENT = HERE / ("client.exe" if sys.platform=="win32" else "client")
FRAME_SIZE = 1104
DATA = 80


FILE_CALLS = {
    "_read": 3, "_write": 4, "_open": 5, "_close": 6, "_unlink": 10,
    "_access": 33, "_dup": 41, "_dup2": 90, "_fcntl": 92, "_fsync": 95,
    "_rename": 128, "_lseek": 199, "_ftruncate": 201, "_getpid": 20,
    "_getuid": 24, "_geteuid": 25, "_getppid": 39, "_getegid": 43,
    "_getgid": 47, "_gettimeofday": 116, "_sysctl": 202,
}


def exchange(bridge, frame):
    bridge.stdin.write(frame)
    bridge.stdin.flush()
    reply = bridge.stdout.read(FRAME_SIZE)
    if len(reply) != FRAME_SIZE:
        raise Unsupported("Darwin 调用进程未返回完整帧")
    return reply


def operation(bridge, number, *args, payload=b""):
    frame = bytearray(FRAME_SIZE)
    struct.pack_into("<8Qq", frame, 0, *args, *([0]*(8-len(args))), number)
    frame[DATA+8:DATA+8+len(payload)] = payload
    reply = exchange(bridge, frame)
    result, = struct.unpack_from("<Q", reply)
    if reply[72]:
        raise Unsupported(f"客户文件操作 {number} 返回 Darwin 错误 {result}")
    return result, reply[DATA+8:]


def guest_name(name):
    raw = name.encode("utf-8")
    if not 0 < len(raw) < 96 or b"\0" in raw:
        raise ValueError("客户文件名应为 1 到 95 个 UTF-8 字节")
    return raw + b"\0"


def put(bridge, source, guest):
    path = Path(source)
    if not path.is_file() or path.stat().st_size > 1 << 20:
        raise ValueError("请选择不超过 1 MiB 的普通文件")
    with path.open("rb") as file:
        fd, _ = operation(bridge, 5, 8, 0xa01, payload=guest_name(guest))
        while chunk := file.read(1016):
            operation(bridge, 4, fd, 8, len(chunk), payload=chunk)
        operation(bridge, 6, fd)


def get(bridge, guest, dest):
    fd, _ = operation(bridge, 5, 8, 0, payload=guest_name(guest))
    content = bytearray()
    while True:
        count, chunk = operation(bridge, 3, fd, 8, 1016)
        if not count:
            break
        content.extend(chunk[:count])
    operation(bridge, 6, fd)
    # The output path comes only from our command line, never from the guest.
    with Path(dest).open("xb") as file:
        file.write(content)


class Guest(MacProcess):
    # The 1 MiB line-ending conversion performs a loop for every input byte.
    instruction_limit = 32_000_000
    supported = MacProcess.supported | FILE_CALLS.keys() | {"___error"}

    def __init__(self, image, bridge):
        self.bridge = bridge
        super().__init__(image)
        self.errno_ptr = self.allocate(4)

    def dispatch(self, name, args, stack):
        if name == "___error":
            return self.errno_ptr
        if name not in FILE_CALLS:
            return super().dispatch(name, args, stack)
        if name == "_gettimeofday":
            self.cpu.reg_write(UC_ARM64_REG_X0 + 2, 0)
        self.handle_syscall(self.cpu, FILE_CALLS[name])
        result = self.cpu.reg_read(UC_ARM64_REG_X0)
        if self.cpu.reg_read(UC_ARM64_REG_NZCV) & (1 << 29):
            self.cpu.mem_write(self.errno_ptr, struct.pack("<I", result))
            return -1
        return result

    def handle_syscall(self, cpu, number):
        x = [cpu.reg_read(UC_ARM64_REG_X0 + i) for i in range(8)]
        if number == 1 or (number in (3, 4) and x[0] < 3):
            return super().handle_syscall(cpu, number)
        guest_args = list(x)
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

        if number in (5, 10, 33, 128):
            bind(0, len(self.cstring(x[0])) + 1, write=False)
            if number == 128:
                bind(1, len(self.cstring(x[1])) + 1, write=False)
        elif number in (3, 4):
            # Partial reads and writes allow clients to handle larger files.
            x[2] = min(x[2], 1016)
            bind(1, x[2], write=number == 3)
        elif number in (-10, -15):
            bind(1, 8)
        elif number == -40:
            count, = struct.unpack("<I", cpu.mem_read(x[4], 4))
            bind(3, min(count, 10) * 4)
            bind(4, 4)
        elif number == 202:  # sysctl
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
        reply = exchange(self.bridge, frame)
        value, = struct.unpack_from("<Q", reply)
        carry, mapped_size = struct.unpack_from("<II", reply, 72)
        if number in (-10, -15) and value == 0:
            address, = struct.unpack_from("<Q", reply, DATA + x[1])
            cpu.mem_map(address, mapped_size, 3 if number == -10 else x[5])
        elif number == -12 and value == 0:
            cpu.mem_unmap(guest_args[1], mapped_size)
        elif number == -14 and value == 0:
            cpu.mem_protect(guest_args[1], mapped_size, x[4])
        if not carry and (number >= 0 or value == 0 or (number == -31 and value == 0x10004004)):

            for address, start, n in outputs:
                cpu.mem_write(address, reply[start:start + n])
        flags = cpu.reg_read(UC_ARM64_REG_NZCV) & ~(1 << 29)
        cpu.reg_write(UC_ARM64_REG_NZCV, flags | carry << 29)
        cpu.reg_write(UC_ARM64_REG_X0, value)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", action="store_true", help="在 Linux 中使用内核模块处理调用")
    parser.add_argument("--put", action="append", nargs=2, default=[], metavar=("HOST", "GUEST"),
                        help="把一个指定的本地文件复制到会话")
    parser.add_argument("--get", action="append", nargs=2, default=[], metavar=("GUEST", "HOST"),
                        help="正常退出后取回指定文件，拒绝覆盖")
    parser.add_argument("program", type=Path)
    parser.add_argument("arguments", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = [CLIENT, *(["--device"] if args.device else []), "frames"]
    try:
        binary = executable(args.program)
        image = Image(binary.read_bytes())
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as bridge:
            for source, name in args.put:
                put(bridge, source, name)
            guest = Guest(image, bridge)
            code = guest.run([binary.name, *args.arguments])
            if guest.resume_at is not None:
                from cocoa_window import show
                code = show(guest)
            if not code:
                for name, dest in args.get:
                    get(bridge, name, dest)
            sys.stdout.buffer.write(guest.stdout)
            sys.stderr.buffer.write(guest.stderr)
        return code or bridge.returncode
    except (ValueError, OSError, UcError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    sys.exit(main())
