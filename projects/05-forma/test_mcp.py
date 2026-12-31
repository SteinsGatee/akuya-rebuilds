"""Verify the stdio service end-to-end, including geometry and PNG exports."""

import base64
import json
import struct
import subprocess
import tempfile
from pathlib import Path

binary = Path("target/debug/cutplane").resolve()
features = json.loads(Path("examples/clip.json").read_text())["features"]


def call(name):
    return {"name": "build_part", "arguments": {"name": name, "features": features}}


with tempfile.TemporaryDirectory() as td:
    child = subprocess.Popen(
        [str(binary), "mcp"], cwd=td, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE
    )

    def rpc(rid, method, params):
        data = {"jsonrpc": "2.0", "method": method, "params": params}
        if rid:
            data["id"] = rid
        print(json.dumps(data), file=child.stdin, flush=True)
        if rid:
            response = json.loads(child.stdout.readline())
            assert response["id"] == rid
            return response["result"]

    try:
        assert "tools" in rpc(1, "initialize", {"protocolVersion": "2025-11-25"})["capabilities"]
        rpc(None, "notifications/initialized", {})
        assert rpc(2, "tools/list", {})["tools"][0]["name"] == "build_part"
        assert rpc(3, "tools/call", call("../bad"))["isError"]
        result = rpc(4, "tools/call", call("clamp"))["content"]
        assert rpc(5, "tools/call", call("clamp"))["isError"]
        directory = Path(td) / "clamp"
        report = json.loads((directory / "measurements.json").read_text())
        assert json.loads(result[0]["text"])["measurements"] == report
        preview = base64.b64decode(result[1]["data"])
        assert preview == (directory / "preview.png").read_bytes()
        assert preview.startswith(b"\x89PNG") and struct.unpack_from(">II", preview, 16) == (
            840,
            560,
        )
        stl = (directory / "part.stl").read_bytes()
        assert len(stl) == report["triangles"] * 50 + 84
        obj = (directory / "part.obj").read_text()
        assert obj.count("\nf ") == report["triangles"]
        assert obj.count("\nv ") == report["vertices"]
        print("MCP initialize/list/build verified with OBJ, binary STL, measurements and PNG")
    finally:
        child.stdin.close()
        child.wait(timeout=5)
