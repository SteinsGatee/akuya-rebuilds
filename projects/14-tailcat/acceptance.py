"""Two-process CLI acceptance checks using loopback endpoints only."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile


def scenarios(binary, base, listener_key, listener_pub, client_key, client_pub):
    @contextmanager
    def spawn(*args, data=b""):
        with tempfile.TemporaryFile() as stdin, tempfile.TemporaryFile() as stdout:
            stdin.write(data)
            stdin.seek(0)
            proc = subprocess.Popen([binary, *map(str, args)], stdin=stdin, stdout=stdout, stderr=subprocess.PIPE)
            try:
                token = proc.stderr.readline().decode().strip()
                if not token.startswith("pp1_"):
                    raise AssertionError(token)
                yield token, stdout
                code = proc.wait(timeout=10)
                message = proc.stderr.read()
                assert code == 0, message
                assert b"path=udp" in message
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()

    def call(*args, data=b""):
        proc = subprocess.run([binary, *map(str, args)], input=data, timeout=20, capture_output=True)
        assert proc.returncode == 0, proc.stderr.decode()
        return proc

    def finish(stdout):
        stdout.seek(0)
        return stdout.read()

    assert call("pub", listener_key).stdout.decode().strip() == listener_pub
    png = base / "invite.png"
    with spawn("listen", "-qr-file", png, "-key", listener_key, "-allow", client_pub) as (invite, out):
        parsed = json.loads(call("inspect", invite).stdout)
        assert parsed["Service"] == "pipe" and parsed["Public"] == listener_pub
        assert "Secret" not in parsed
        secret = base / "pairing.txt"
        secret.write_text(invite + "\n")
        payload = os.urandom(127*1024+13)
        call("dial", "-key", client_key, "-allow", listener_pub, "@" + str(secret), data=payload)
        assert finish(out) == payload
        assert png.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
        if os.name != "nt":
            assert png.stat().st_mode & 0o077 == 0

    left, right = os.urandom(200001), os.urandom(180017)
    with spawn("chat", data=left) as (invite, out):
        assert call("chat", invite, data=right).stdout == left
        assert finish(out) == right

    source = base / "tree"
    destination = base / "inbox"
    source.mkdir()
    destination.mkdir()
    (source / "empty").mkdir()
    (source / "文件.bin").write_bytes(left)
    (source / "zero").touch()
    (destination / "tree").write_text("keep me")
    with spawn("recv", destination) as (invite, out):
        result = call("cp", "-progress", source, invite + ":")
        assert b"200001/200001" in result.stderr
        delivered = Path(finish(out).decode().strip())
        assert (delivered / "文件.bin").read_bytes() == left
        assert (delivered / "empty").is_dir() and (delivered / "zero").stat().st_size == 0
        assert (destination / "tree").read_text() == "keep me"
    with spawn("offer", source / "文件.bin") as (invite, _):
        saved = Path(call("cp", invite + ":", destination).stdout.decode().strip())
        assert saved.read_bytes() == left

    with spawn("offer", source) as (invite, _):
        records = json.loads(call("ls", "-json", invite).stdout)
        assert {item["name"] for item in records} == {"tree", "tree/empty", "tree/文件.bin", "tree/zero"}
    with spawn("offer", source) as (invite, _):
        saved = Path(call("cp", invite + ":tree/文件.bin", destination).stdout.decode().strip())
        assert saved.name == "文件.bin" and saved.read_bytes() == left
        assert len(list(saved.parent.iterdir())) == 1

    with spawn("serve", "ping") as (invite, _):
        result = json.loads(call("ping", "-json", "-count", "4", invite).stdout)
        assert result["samples"] == 4 and result["path"] == "udp" and result["mean_ms"] > 0
    with spawn("serve", "perf") as (invite, _):
        result = json.loads(call("perf", "-json", "-bytes", "1048576", "-bidir", invite).stdout)
        assert result["sent_bytes"] == result["received_bytes"] == 1048576
        assert result["sent_mbps"] > 0 and result["received_mbps"] > 0
    print("Validated one-use addresses, QR, pinned peers, duplex, inbox, offer, selective copy, ping and bidirectional benchmark")
