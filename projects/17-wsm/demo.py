"""Assemble a tiny, unsigned Mach-O test bundle without an Apple SDK.

The instruction words below form a small main() routine. Clang-built examples
live under examples/. This program is intended for the local emulator.
"""
from pathlib import Path
import struct

PAGE = 0x4000
BASE = 0x100000000
ENTRY = 512


def minimal_note():
    text = bytearray(PAGE)
    code = []

    def adr(reg, target):
        delta = target - (ENTRY + len(code) * 4)
        code.append(0x10000000 | (delta & 3) << 29 | ((delta >> 2) & 0x7FFFF) << 5 | reg)

    def call(index):
        adr(8, PAGE + 8 * index)
        code.extend([0xF9400108, 0xD63F0100])  # ldr x8,[x8] / blr x8

    def cf_string():
        code.extend([0xD2800000, 0x52802002, 0x72A10002])  # NULL allocator, UTF-8
        call(0)

    # Save LR, argc and argv in x22, x20 and x21. Reserve two stack arguments.
    code.extend([0xAA1E03F6, 0xAA0003F4, 0xAA0103F5, 0xD10043FF, 0xA9007FFF])
    adr(1, 768)
    cf_string()
    code.append(0xAA0003F3)  # x19 = title
    code.extend([0x71000A9F, 0x5400006B, 0xF94006A1, 0x14000002])  # argc >= 2 ? argv[1] :
    adr(1, 832)             # default body
    cf_string()
    code.extend([0xAA0003E5, 0xAA1303E4, 0xD2800020])  # x5 = body, x4 = title, x0 = 1
    code.extend(0xD2800000 | register for register in (1, 2, 3, 6, 7))
    call(1)
    code.extend([0x910043FF, 0xAA1603FE, 0xD65F03C0])  # restore stack and return
    struct.pack_into(f"<{len(code)}I", text, ENTRY, *code)
    for at, string in ((768, "纸条"), (832, "一份从 ARM64 程序送来的消息。")):
        encoded = string.encode()
        text[at:at + len(encoded)] = encoded

    names = [b"_CFStringCreateWithCString\0", b"_CFUserNotificationDisplayAlert\0"]
    starts = struct.pack("<3I", 2, 0, 12)
    segment = struct.pack("<IHHQIHH", 24, PAGE, 6, PAGE, 0, 1, 0)
    imports = struct.pack("<2I", 1, 1 + (len(names[0]) << 9))
    fixups = struct.pack("<7I", 0, 28, 64, 72, 2, 1, 0) + starts + segment + imports + b"".join(names)
    data = bytearray(PAGE)
    struct.pack_into("<QQ", data, 0, (1 << 63) | (2 << 51), (1 << 63) | 1)
    commands = [
        struct.pack("<2I16s4Q4I", 0x19, 72, b"__TEXT", BASE, PAGE, 0, PAGE, 5, 5, 0, 0),
        struct.pack("<2I16s4Q4I", 0x19, 72, b"__DATA_CONST", BASE + PAGE, PAGE, PAGE, PAGE, 3, 3, 0, 0),
        struct.pack("<2I2Q", 0x80000028, 24, ENTRY, 0),
        struct.pack("<4I", 0x80000034, 16, 2 * PAGE, len(fixups)),
    ]
    cmd = b"".join(commands)
    struct.pack_into("<8I", text, 0, 0xFEEDFACF, 0x100000C, 0, 2, len(commands), len(cmd), 0, 0)
    text[32:32 + len(cmd)] = cmd
    return bytes(text + data + fixups)


def build(root):
    app = Path(root) / "Postcard.app"
    contents = app / "Contents"
    (contents / "MacOS").mkdir(parents=True, exist_ok=True)
    plist = Path(__file__).with_name("examples") / "Info.plist"
    (contents / "Info.plist").write_bytes(plist.read_bytes())
    (contents / "MacOS" / "Note").write_bytes(minimal_note())
    return app


if __name__ == "__main__":
    print(build("build"))
