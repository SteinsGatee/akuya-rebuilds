"""Optional test: a loopback-only SSH server whitelists our private sample.

The server cannot run arbitrary commands. Both host and client keys and the
OpenSSH configuration live in one disposable directory.
"""
import asyncio
from pathlib import Path
import tempfile

import asyncssh

from bridge import command, Channel


async def main():
    host_key = asyncssh.generate_private_key("ssh-ed25519")
    client_key = asyncssh.generate_private_key("ssh-ed25519")

    class OnlySample(asyncssh.SSHServer):
        def begin_auth(self, username):
            return True

        def public_key_auth_supported(self):
            return True

        def validate_public_key(self, username, key):
            return username == "sample" and key == client_key.convert_to_public()

    async def handle(session):
        if session.command != ".local/bin/seat-host --sample":
            session.exit(1)
            return
        peer = await asyncio.create_subprocess_exec(
            *command(None,True), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        )

        async def transfer(source, sink):
            while chunk := await source.read(65536):
                sink.write(chunk)
                await sink.drain()
            sink.write_eof()

        try:
            await asyncio.gather(transfer(session.stdin, peer.stdin), transfer(peer.stdout, session.stdout))
        finally:
            if peer.returncode is None:
                await peer.wait()
            session.exit(peer.returncode)

    def check(config):
        cmd = command("only-sample", True)
        cmd[1:1] = ["-F", str(config)]
        with Channel(cmd) as stream:
            assert stream.request("list")[0]["apps"][0]["id"] == "counter"
            stream.request("open",id="counter")
            before, first = stream.request("frame")
            after, last = stream.request("frame",events=[
                {"type":"down","x":0.72,"y":0.79},
                {"type":"up","x":0.72,"y":0.79},
                {"type":"text","text":"回环输入"},
                {"type":"copy"},
            ])
            assert before["count"] == 0 and after["count"] == 1
            assert after["selection"] == "回环输入"
            assert first.tobytes() != last.tobytes()
        assert stream.proc.returncode == 0
        print("ok  loopback OpenSSH, pinned host key, private window, Unicode and pointer delivery")

    async with asyncssh.create_server(OnlySample, "127.0.0.1", 0, server_host_keys=[host_key],
                                      process_factory=handle, encoding=None) as server:
        with tempfile.TemporaryDirectory() as base:
            root = Path(base)
            port = server.get_port()
            private = root / "identity"
            private.write_bytes(client_key.export_private_key())
            private.chmod(0o600)
            known = root / "known"
            known.write_bytes(f"[127.0.0.1]:{port} ".encode() + host_key.export_public_key())
            config = root / "config"
            config.write_text(f'''Host only-sample
    HostName 127.0.0.1
    Port {port}
    User sample
    IdentityFile "{private}"
    IdentitiesOnly yes
    IdentityAgent none
    UserKnownHostsFile "{known}"
''')
            await asyncio.wait_for(asyncio.to_thread(check,config), timeout=30)


if __name__ == "__main__":
    asyncio.run(main())
