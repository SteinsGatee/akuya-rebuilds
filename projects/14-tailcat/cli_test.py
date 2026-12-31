"""Run two separate processes against real UDP sockets on the loopback interface."""
from pathlib import Path
import os
import socket
import subprocess
import tempfile

from acceptance import scenarios

with tempfile.TemporaryDirectory() as td:
    binary = str(Path(td) / ("paperpipe.exe" if os.name == "nt" else "paperpipe"))
    subprocess.run(["go", "build", "-o", binary, "."], check=True)
    def pair(name):
        path = str(Path(td) / name)
        pub = subprocess.check_output([binary, "keygen", path], text=True).strip()
        assert pub.startswith("nodekey:")
        assert subprocess.run([binary, "keygen", path], capture_output=True).returncode != 0
        return path, pub

    ak, ap = pair("a.key")
    bk, bp = pair("b.key")
    with socket.socket(type=socket.SOCK_DGRAM) as a, socket.socket(type=socket.SOCK_DGRAM) as b:
        a.bind(("127.0.0.1", 0))
        b.bind(("127.0.0.1", 0))
        pa = str(a.getsockname()[1])
        pb = str(b.getsockname()[1])

    data = os.urandom(512 * 1024 + 7)
    with tempfile.TemporaryFile() as out:
        listener = subprocess.Popen([binary, "receive", "-key", ak, "-peer", bp, "-port", pa,
                                     "-from", "127.0.0.1:" + pb], stdout=out, stderr=subprocess.PIPE)
        try:
            assert listener.stderr.readline().startswith(b"listening on UDP ")
            subprocess.run([binary, "send", "-key", bk, "-peer", ap, "-port", pb,
                            "-to", "127.0.0.1:" + pa], input=data, check=True, timeout=20)
            assert listener.wait(timeout=5) == 0, listener.stderr.read()
            out.seek(0)
            assert out.read() == data
        finally:
            if listener.poll() is None:
                listener.kill()
                listener.wait()
    scenarios(binary, Path(td), ak, ap, bk, bp)
print("Two processes transferred 524295 bytes without a control server")
