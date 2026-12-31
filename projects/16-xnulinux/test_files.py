"""Run the same compiled Mach-O natively and through the Darwin bridge."""
import platform
from pathlib import Path
import subprocess
import sys
import tempfile


def run():
    flags = sys.argv[1:]
    binary = Path("build/normalize")
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        source, dest = root / "source.txt", root / "out.txt"
        # The first CR/LF spans two guest reads. Include NUL and Unicode data.
        raw = b"a"*767 + b"\r\n" + ("冬日\r\n晴\r".encode()+b"one\x00two\n")*1000
        expected = raw.replace(b"\r\n",b"\n").replace(b"\r",b"\n")
        source.write_bytes(raw)
        command = [sys.executable, "run_macho.py", *flags, "--put", source, "input",
                   "--get", "output", dest, binary, "input", "output"]
        result = subprocess.run(command, check=True, capture_output=True)
        assert dest.read_bytes() == expected
        assert source.read_bytes() == raw
        assert result.stdout == f"input={len(raw)} output={len(expected)}\n".encode()
        if platform.system() == "Darwin" and platform.machine() == "arm64":
            native = subprocess.run([binary, source, root/"native"], check=True, capture_output=True)
            assert result.stdout == native.stdout and (root/"native").read_bytes() == expected
        dest.write_bytes(b"keep this")
        assert subprocess.run(command, capture_output=True).returncode != 0
        assert dest.read_bytes() == b"keep this"
        dest.unlink()
        # The guest cannot read an arbitrary existing host file by path.
        missing = subprocess.run([sys.executable, "run_macho.py", *flags, "--get",
                                  "output", dest, binary, source, "output"], capture_output=True)
        assert missing.returncode == 3 and not dest.exists()
        worst = b"qx\r\n" * (1 << 18)
        source.write_bytes(worst)
        subprocess.run(command, check=True, capture_output=True)
        assert dest.read_bytes() == b"qx\n" * (1 << 18)
        dest.unlink()
        source.write_bytes(worst + b"!")
        oversized = subprocess.run(command, capture_output=True)
        assert oversized.returncode != 0 and not dest.exists()
        print(f"ok  {len(raw)} bytes + 1 MiB through Mach-O files, size limit and exclusive export")


if __name__ == "__main__":
    run()
