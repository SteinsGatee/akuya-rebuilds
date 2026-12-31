"""Minimal ARM64 Mach-O loader. No host dynamic libraries are opened."""
from dataclasses import dataclass
from pathlib import Path
import plistlib
import struct


class Unsupported(ValueError):
    pass


ARM64 = 0x0100000C
MAIN = 0x80000028
SEGMENT64 = 0x19
CHAINED_FIXUPS = 0x80000034


def region(data, offset, length):
    if offset < 0 or offset + length > len(data):
        raise Unsupported("Mach-O 数据区超出文件范围")
    return data[offset:offset + length]


def unpack(data, offset, fmt):
    return struct.unpack(fmt, region(data, offset, struct.calcsize(fmt)))


def executable(path):
    path = Path(path)
    if not path.is_dir():
        return path
    contents = path / "Contents"
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    name = info.get("CFBundleExecutable")
    if not name or name in (".", "..") or any(c in name for c in "/\\:"):
        raise Unsupported("缺少有效的 CFBundleExecutable")
    return contents / "MacOS" / name


def thin_arm64(data):
    if data[:4] not in (b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf"):
        return data
    fmt = ">IIQQII" if data[3] == 0xBF else ">IIIII"
    count, = unpack(data, 4, ">I")
    for i in range(count):
        cpu, subtype, offset, size, *_ = unpack(data, 8 + i * struct.calcsize(fmt), fmt)
        if cpu == ARM64 and subtype & 0xFFFFFF == 0:
            return region(data, offset, size)
    raise Unsupported("通用程序中缺少 arm64 切片")


@dataclass
class Segment:
    name: str
    address: int
    size: int
    flags: int
    data: bytes


class Image:
    def __init__(self, blob):
        raw = thin_arm64(blob)
        magic, cpu, subtype, kind, count, size, _, _ = unpack(raw, 0, "<8I")
        if (magic, cpu, subtype & 0xFFFFFF, kind) != (0xFEEDFACF, ARM64, 0, 2):
            raise Unsupported("需要 arm64 的 64 位 Mach-O 可执行文件")
        commands = region(raw, 32, size)
        self.segments = []
        self.fixups = b""
        offset, main, base = 0, None, None
        for _ in range(count):
            op, length = unpack(commands, offset, "<2I")
            if length < 8 or length % 8:
                raise Unsupported("无效加载命令长度")
            cmd = region(commands, offset, length)
            if op == SEGMENT64:
                name, addr, memsize, at, n, _, flags = unpack(cmd, 8, "<16s4Q2I")
                name = name.rstrip(b"\0").decode("ascii")
                if name == "__TEXT":
                    base = addr
                if name != "__PAGEZERO" and (n > memsize or memsize > 128 << 20 or addr % 4096):
                    raise Unsupported("程序段过大或地址未对齐")
                self.segments.append(Segment(name, addr, memsize, flags, region(raw, at, n)))
            elif op == MAIN:
                main, = unpack(cmd, 8, "<Q")
            elif op == CHAINED_FIXUPS:
                start, length_bytes = unpack(cmd, 8, "<2I")
                self.fixups = region(raw, start, length_bytes)
            elif op in (0x22, 0x80000022) and any(unpack(cmd, 8, "<8I")):
                raise Unsupported("仅支持 chained fixups，请使用较新的 macOS 目标重新编译")
            offset += length
        if base is None or main is None or offset != size:
            raise Unsupported("缺少 __TEXT、LC_MAIN 或加载命令不完整")
        self.base = base
        self.entry = base + main
        if not any(s.flags & 4 and s.address <= self.entry < s.address + len(s.data)
                   for s in self.segments):
            raise Unsupported("入口不在可执行段内")

    def relocate(self, resolve):
        """Yield (guest address, relocated pointer) for dyld's chained imports."""
        if not self.fixups:
            return
        f = self.fixups
        version, starts, imports, strings, count, kind, compressed = unpack(f, 0, "<7I")
        if version or compressed or kind not in (1, 2, 3):
            raise Unsupported("暂未支持的 dyld 导入格式")
        names = []
        layout = {1: "<I", 2: "<Ii", 3: "<Qq"}[kind]
        for i in range(count):
            bits, *addend = unpack(f, imports + i * struct.calcsize(layout), layout)
            where = strings + (bits >> (32 if kind == 3 else 9))
            end = f.find(b"\0", where)
            if end == -1:
                raise Unsupported("导入符号缺少结束符")
            names.append((f[where:end].decode("utf-8"), sum(addend)))
        num_segments, = unpack(f, starts, "<I")
        if num_segments > len(self.segments):
            raise Unsupported("无效重定位段数")
        for i, seg in enumerate(self.segments[:num_segments]):
            table, = unpack(f, starts + 4 + i * 4, "<I")
            if not table:
                continue
            pos = starts + table
            n, pagesize, fmt, relative, _, npages = unpack(f, pos, "<IHHQIH")
            if fmt not in (2, 6) or self.base + relative != seg.address or n < 22 + npages * 2:
                raise Unsupported("只支持 DYLD_CHAINED_PTR_64 和 PTR_64_OFFSET")
            for page in range(npages):
                first, = unpack(f, pos + 22 + page * 2, "<H")
                if first == 0xFFFF:
                    continue
                if first & 0x8000:
                    raise Unsupported("暂未支持同页多条重定位链")
                cursor = first
                while True:
                    if cursor + 8 > pagesize:
                        raise Unsupported("重定位链超出页范围")
                    off = page * pagesize + cursor
                    word, = unpack(seg.data, off, "<Q")
                    if word >> 63:
                        ordinal = word & 0xFFFFFF
                        if ordinal >= count:
                            raise Unsupported("导入序号越界")
                        name, extra = names[ordinal]
                        target = resolve(name) + extra + ((word >> 24) & 0xFF)
                    else:
                        target = word & ((1 << 36) - 1)
                        if fmt == 6:
                            target += self.base
                        target |= ((word >> 36) & 0xFF) << 56
                    yield seg.address + off, target
                    delta = (word >> 51) & 0xFFF
                    if not delta:
                        break
                    cursor += delta * 4
