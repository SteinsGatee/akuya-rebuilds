"""Exercise the same binary bridge that the Mach-O runner uses."""
import struct
import subprocess

FRAME = struct.Struct("<8QqII1024s")


def packet(trap, *registers, data=b""):
    return FRAME.pack(*registers, *([0] * (8 - len(registers))), trap, 0, 0, data)


def call(*frames):
    result = subprocess.check_output(["./client", "frames"], input=b"".join(frames))
    assert len(result) == len(frames) * FRAME.size
    return list(FRAME.iter_unpack(result))


def check():
    name = b"\0" * 8 + b"ticket\0"
    open_file, write, seek, read, close = call(
        packet(5, 8, 0x202, data=name),
        packet(4, 3, 16, 6, data=b"\0"*16 + b"ticket"),
        packet(199, 3, 0, 0),
        packet(3, 3, 8, 6),
        packet(6, 3),
    )
    assert [item[0] for item in (open_file, write, seek, read, close)] == [3, 6, 0, 6, 0]
    assert read[-1][8:14] == b"ticket"
    missing, bad_pointer, vm = call(packet(5, 8, 0, data=name),
                                    packet(5, 1023, 0, data=b"x"*1024),
                                    packet(-10, 0x103, 8, 4096, 1))
    assert missing[0] == 2 and missing[9] == 1  # ENOENT in a different session
    assert bad_pointer[0] == 14 and bad_pointer[9] == 1
    assert vm[0] == 0 and vm[10] >= 4096 and struct.unpack_from("<Q", vm[-1], 8)[0] == 0x300000000
    assert subprocess.run(["./client", "frames"], input=b"short").returncode == 2
    print("ok  binary frame marshalling, session-local files, malformed inputs and VM address")


if __name__ == "__main__":
    check()
