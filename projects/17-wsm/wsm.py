"""Run small ARM64 Mac applications in a local CPU emulator."""
import argparse
from pathlib import Path
import os
import re
import struct
import sys
import time

from unicorn import Uc, UcError, UC_ARCH_ARM64, UC_MODE_ARM, UC_HOOK_CODE, UC_HOOK_INTR
from unicorn.arm64_const import (
    UC_ARM64_REG_X0, UC_ARM64_REG_X16, UC_ARM64_REG_SP, UC_ARM64_REG_LR, UC_ARM64_REG_PC,
    UC_ARM64_REG_NZCV,
)
from macho import Image, Unsupported, executable
from appkit import AppKit, CLASS_PREFIX, IMPORTS

STUBS = 0x600000000
RETURN = STUBS + 0xF00
STACK = 0x700000000
HEAP = 0x800000000
MAX_IO = 1 << 20
SUPPORTED = {
    "_puts", "_putchar", "_printf", "_atoi", "_strlen", "_strcmp", "_write", "_read",
    "_exit", "__exit", "_getpid", "_memcpy", "_memmove", "_memset", "_malloc", "_free",
    "_mach_absolute_time", "_mach_timebase_info", "_CFStringCreateWithCString",
    "_CFRelease", "_CFUserNotificationDisplayAlert",
}


def signed(value, bits=64):
    return (value + (1 << (bits - 1))) % (1 << bits) - (1 << (bits - 1))


class MacProcess:
    supported = SUPPORTED | IMPORTS | {"_open", "_close", "_fsync"}
    instruction_limit = 2_000_000

    def __init__(self, image, stdin=b"", alert=None):
        self.cpu = Uc(UC_ARCH_ARM64, UC_MODE_ARM)
        self.input = stdin
        self.stdout, self.stderr = bytearray(), bytearray()
        self.alert = alert
        self.status = None
        self.entry = image.entry
        self.heap = HEAP
        self.symbols = {}
        self.cfstrings = {}
        self.appkit = AppKit(self)
        self.resume_at = None
        self.files = {}
        self.descriptors = {}
        self.cpu.mem_map(STUBS, 4096, 5)
        self.cpu.mem_map(STACK, 1 << 20, 3)
        self.cpu.mem_map(HEAP, 8 << 20, 3)
        memory = 0
        for seg in image.segments:
            if seg.name == "__PAGEZERO" or not seg.size:
                continue
            memory += seg.size
            if memory > 256 << 20:
                raise Unsupported("映射的程序超过 256 MiB")
            self.cpu.mem_map(seg.address, (seg.size + 4095) & ~4095, seg.flags & 7)
            if seg.data:
                self.cpu.mem_write(seg.address, seg.data)
        for ptr, value in image.relocate(self.resolve):
            self.cpu.mem_write(ptr, struct.pack("<Q", value))
        self.cpu.hook_add(UC_HOOK_INTR, self.syscall)
        self.cpu.hook_add(UC_HOOK_CODE, self.import_call, begin=STUBS, end=RETURN - 1)

    def resolve(self, name):
        if name.startswith(CLASS_PREFIX):
            return self.appkit.class_ref(name[len(CLASS_PREFIX):])
        if name not in self.supported:
            raise Unsupported(f"尚未实现导入函数 {name}")
        if name not in self.symbols:
            address = STUBS + 4 * len(self.symbols)
            self.symbols[name] = address
            self.cpu.mem_write(address, struct.pack("<I", 0xD65F03C0))  # ret
        return self.symbols[name]

    def allocate(self, length):
        end = self.heap + ((max(length, 1) + 15) & ~15)
        if end > HEAP + (8 << 20):
            raise Unsupported("程序已用完 8 MiB 临时堆")
        start, self.heap = self.heap, end
        return start

    def cstring(self, addr):
        data = bytearray()
        while len(data) < MAX_IO:
            size = min(256, 4096 - (addr % 4096))
            block = self.cpu.mem_read(addr, size)
            nul = block.find(0)
            if nul >= 0:
                return bytes(data + block[:nul])
            addr += size
            data.extend(block)
        raise Unsupported("字符串没有结束符或超过 1 MiB")

    def emit(self, fd, text):
        buf = self.stdout if fd == 1 else self.stderr
        if len(buf) + len(text) > MAX_IO:
            raise Unsupported("程序输出超过 1 MiB")
        buf.extend(text)
        return len(text)

    def finish(self, code):
        self.status = code & 255
        self.cpu.emu_stop()
        return 0

    def sys_io(self, number, fd, ptr, n):
        if n > MAX_IO:
            raise Unsupported("单次读写超过 1 MiB")
        if number == 4 and fd in (1, 2):
            return self.emit(fd, self.cpu.mem_read(ptr, n)) if n else 0
        if number == 3 and fd == 0:
            data, self.input = self.input[:n], self.input[n:]
            if data:
                self.cpu.mem_write(ptr, data)
            return len(data)
        return -9

    def syscall(self, cpu, interrupt, _):
        pc = cpu.reg_read(UC_ARM64_REG_PC)
        if interrupt != 2 or cpu.mem_read(pc - 4, 4) != b"\x01\x10\x00\xd4":
            raise Unsupported(f"未实现的 ARM64 陷入 {interrupt}")
        self.handle_syscall(cpu, signed(cpu.reg_read(UC_ARM64_REG_X16), 32))

    def handle_syscall(self, cpu, number):
        a, b, c = [cpu.reg_read(UC_ARM64_REG_X0 + i) for i in range(3)]
        if number == 1:
            self.finish(a)
            return
        if number in (3, 4):
            result = self.sys_io(number, a, b, c)
        elif number == 20:
            result = os.getpid()
        else:
            result = -78  # ENOSYS
        flags = cpu.reg_read(UC_ARM64_REG_NZCV) & ~(1 << 29)
        cpu.reg_write(UC_ARM64_REG_NZCV, flags | ((result < 0) << 29))
        cpu.reg_write(UC_ARM64_REG_X0, abs(result))

    def printf(self, fmt, stack):
        # Integer and pointer variadic arguments use stack slots on Darwin ARM64.
        out = bytearray()
        pos = 0
        for match in re.finditer(rb"%(?:ll|l|z)?[dsuixc%]", fmt):
            start, pos_next = match.span()
            if b"%" in fmt[pos:start]:
                raise Unsupported("printf 格式不受支持")
            out.extend(fmt[pos:start])
            pos = pos_next
            spec = match.group()
            if spec == b"%%":
                out.append(37)
                continue
            val, = struct.unpack("<Q", self.cpu.mem_read(stack, 8))
            stack += 8
            bits = 32 if len(spec) == 2 else 64
            if spec.endswith(b"s"):
                text = self.cstring(val)
            elif spec.endswith(b"c"):
                text = bytes([val & 255])
            elif spec.endswith((b"d", b"i")):
                text = str(signed(val, bits)).encode()
            elif spec.endswith(b"x"):
                text = format(val % (1 << bits), "x").encode()
            else:
                text = str(val % (1 << bits)).encode()
            if len(out) + len(text) > MAX_IO:
                raise Unsupported("printf 结果过长")
            out.extend(text)
        if b"%" in fmt[pos:]:
            raise Unsupported("printf 格式不受支持")
        out.extend(fmt[pos:])
        return self.emit(1, out)

    def import_call(self, cpu, address, size, _):
        name = next((k for k, v in self.symbols.items() if v == address), None)
        args = [cpu.reg_read(UC_ARM64_REG_X0 + i) for i in range(8)]
        result = self.dispatch(name, args, cpu.reg_read(UC_ARM64_REG_SP))
        if result is not None:
            cpu.reg_write(UC_ARM64_REG_X0, result & 0xFFFFFFFFFFFFFFFF)

    def wait_for_events(self):
        self.resume_at = self.cpu.reg_read(UC_ARM64_REG_LR)
        self.cpu.emu_stop()

    def redirect(self, function, target, selector, sender):
        for i, value in enumerate((target, selector, sender)):
            self.cpu.reg_write(UC_ARM64_REG_X0+i, value)
        self.cpu.reg_write(UC_ARM64_REG_PC, function)

    def callback(self, function, target, selector, sender):
        if self.resume_at is None:
            raise Unsupported("应用尚未进入事件循环")
        saved = self.cpu.context_save()
        try:
            self.redirect(function, target, selector, sender)
            self.cpu.reg_write(UC_ARM64_REG_LR, RETURN)
            self.cpu.emu_start(function, RETURN, count=self.instruction_limit)
            if self.cpu.reg_read(UC_ARM64_REG_PC) != RETURN:
                raise Unsupported("窗口回调超出指令预算")
        finally:
            self.cpu.context_restore(saved)

    def close_window(self):
        resume, self.resume_at = self.resume_at, None
        if resume is not None:
            self.execute(resume)
        return self.status

    def temporary_file(self, name, args):
        # Only this process's byte arrays. The adjacent Darwin service supplies
        # full descriptor semantics and explicit host imports/exports.
        a,b,c = args[:3]
        if name == "_open":
            path = self.cstring(a)
            if (path not in self.files and not b & 0x200) or (path in self.files and b & 0x800):
                return -1
            if path not in self.files or b & 0x400:
                self.files[path] = bytearray()
            fd = next((i for i in range(3,16) if i not in self.descriptors), None)
            if fd is None:
                return -1
            self.descriptors[fd] = [path, b, 0]
            return fd
        if a not in self.descriptors:
            return -1
        path, flags, pos = self.descriptors[a]
        buf = self.files[path]
        if name == "_close":
            del self.descriptors[a]
            return 0
        if name == "_fsync":
            return 0
        if name == "_read" and flags & 3 != 1:
            data = bytes(buf[pos:pos+c])
            if data:
                self.cpu.mem_write(b,data)
            self.descriptors[a][2] += len(data)
            return len(data)
        if name == "_write" and flags & 3:
            pos = len(buf) if flags & 8 else pos
            if pos+c > MAX_IO:
                return -1
            buf[pos:pos+c] = self.cpu.mem_read(b,c)
            self.descriptors[a][2] = pos+c
            return c
        return -1

    def dispatch(self, name, args, stack):
        a, b, c = args[:3]
        if name in IMPORTS:
            return self.appkit.call(name,args)
        if name in ("_open","_close","_fsync") or (name in ("_read","_write") and a>=3):
            return self.temporary_file(name,args)
        if name == "_puts":
            return self.emit(1, self.cstring(a) + b"\n")
        if name == "_putchar":
            self.emit(1, bytes([a & 255]))
            return a & 255
        if name == "_printf":
            return self.printf(self.cstring(a), stack)
        if name == "_strlen":
            return len(self.cstring(a))
        if name == "_atoi":
            number = re.match(rb"\s*([+-]?\d+)", self.cstring(a))
            return int(number[1]) if number else 0
        if name == "_strcmp":
            x, y = self.cstring(a), self.cstring(b)
            return (x > y) - (x < y)
        if name in ("_exit", "__exit"):
            return self.finish(a)
        if name == "_getpid":
            return os.getpid()
        if name in ("_write", "_read"):
            result = self.sys_io(4 if name == "_write" else 3, a, b, c)
            return -1 if result < 0 else result
        if name == "_malloc":
            return self.allocate(a)
        if name == "_free":
            return 0  # the temporary heap is reclaimed when the process ends
        if name in ("_memcpy", "_memmove", "_memset"):
            if c > MAX_IO:
                raise Unsupported("内存操作超过 1 MiB")
            if c:
                buf = bytes([b & 255]) * c if name == "_memset" else bytes(self.cpu.mem_read(b, c))
                self.cpu.mem_write(a, buf)
            return a
        if name == "_mach_absolute_time":
            return time.monotonic_ns()
        if name == "_mach_timebase_info":
            self.cpu.mem_write(a, struct.pack("<2I", 1, 1))
            return 0
        if name == "_CFStringCreateWithCString":
            if c != 0x08000100:
                raise Unsupported("仅支持 UTF-8 的 CFString")
            handle = self.allocate(8)
            self.cfstrings[handle] = self.cstring(b).decode("utf-8")
            return handle
        if name == "_CFRelease":
            self.cfstrings.pop(a, None)
            return 0
        if name == "_CFUserNotificationDisplayAlert":
            title, message = (self.cfstrings.get(key, "") for key in args[4:6])
            if self.alert is None:
                self.emit(1, (title + "\n" + message + "\n").encode())
                response = 0
            else:
                response = self.alert(title, message)
            pointer, = struct.unpack("<Q", self.cpu.mem_read(stack + 8, 8))
            if pointer:
                self.cpu.mem_write(pointer, struct.pack("<Q", response))
            return 0
        raise Unsupported(f"未实现函数 {name}")

    def run(self, args):
        addresses = []
        for arg in args:
            data = arg.encode("utf-8") + b"\0"
            addr = self.allocate(len(data))
            self.cpu.mem_write(addr, data)
            addresses.append(addr)
        pointers = struct.pack(f"<{len(args)+3}Q", *addresses, 0, 0, 0)
        argv = self.allocate(len(pointers))
        self.cpu.mem_write(argv, pointers)
        env = argv + (len(args) + 1) * 8
        for i, value in enumerate([len(args), argv, env, env + 8]):
            self.cpu.reg_write(UC_ARM64_REG_X0 + i, value)
        self.cpu.reg_write(UC_ARM64_REG_SP, STACK + (1 << 20) - 16)
        self.cpu.reg_write(UC_ARM64_REG_LR, RETURN)
        return self.execute(self.entry)

    def execute(self, pc):
        self.cpu.emu_start(pc, RETURN, count=self.instruction_limit)
        if self.resume_at is not None:
            return None
        if self.status is None:
            if self.cpu.reg_read(UC_ARM64_REG_PC) != RETURN:
                raise Unsupported(f"运行超过 {self.instruction_limit // 10000} 万条指令")
            self.status = self.cpu.reg_read(UC_ARM64_REG_X0) & 255
        return self.status


def launch(path, args=(), stdin=b"", alert=None):
    binary = executable(path)
    process = MacProcess(Image(binary.read_bytes()), stdin=stdin, alert=alert)
    process.run([binary.name, *args])
    return process


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", action="store_true", help="在独立宿主窗口中运行")
    parser.add_argument("--input", default="", help="传给程序标准输入的文字")
    parser.add_argument("program", type=Path, help="arm64 Mach-O 文件或 .app 目录")
    parser.add_argument("arguments", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    try:
        if args.window:
            from window import show
            return show(launch, args.program, args.arguments, args.input)
        result = launch(args.program, args.arguments, args.input.encode("utf-8"))
        if result.resume_at is not None:
            from cocoa_window import show
            show(result)
        sys.stdout.buffer.write(result.stdout)
        sys.stderr.buffer.write(result.stderr)
        return result.status
    except (ValueError, OSError, UcError, ImportError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    sys.exit(main())
