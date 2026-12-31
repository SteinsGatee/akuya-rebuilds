"""Cutplane command line, persistent MCP session and loopback HTTP service."""

import argparse
import base64
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from pipes import OPS, UNITS, Scene
from tempfile import TemporaryDirectory

from interchange import FORMATS, audit, load, render, save, stats

COMMANDS = {
    "eval": "Evaluate a local modelling script. On error the old scene is restored.",
    "parts": "List named solids and their dimensions, topology, volume and area.",
    "draw": "Export an orthographic SVG, optionally at a Z section.",
    "render": "Render a named part or assembly using the CPU renderer.",
    "export": "Write named part or scene to one or several files.",
    "inspect": "Read geometry and report measurements.",
    "convert": "Read and convert a local file.",
    "lint": "Look for small gaps, small dimensions, intersections and broken topology.",
    "checkpoint": "Save the current scene under a label.",
    "restore": "Restore a named checkpoint.",
    "undo": "Undo the most recent successful edit.",
    "spec": "Show modelling operations, input units and supported exports.",
}
PROPERTIES = {
    "code": {"type": "string", "description": "Pipe expressions or compact commands"},
    "name": {"type": "string"},
    "input": {"type": "string"},
    "scene": {"type": "boolean"},
    "part": {"type": "string"},
    "out": {"type": "array", "items": {"type": "string"}},
    "section": {"type": "number"},
    "extrude": {"type": "number"},
    "dialect": {"enum": ["pipe", "compact"]},
    "unit": {"enum": list(UNITS)},
}
REQUIRED = {
    "eval": ["code"],
    "draw": ["out"],
    "export": ["out"],
    "convert": ["input", "out"],
    "inspect": ["input"],
    "checkpoint": ["name"],
    "restore": ["name"],
}
SPEC = {
    "syntax": 'units("mm")\na = box(40,30,4) | fillet(vertical, 3) | cut(cyl(5,8))\nassert volume(a)>0',
    "shapes_and_operators": sorted(OPS),
    "units_mm": UNITS,
    "outputs": FORMATS,
    "default": "last assigned part, units in metres unless specified",
    "scope": "Only modelling expressions, listed calls and arithmetic are evaluated.",
}


def compact(code):
    """Line-oriented shorthand with explicit destination names."""
    expressions = []
    aliases = {
        "mov": "move",
        "scl": "scale",
        "rot": "rot",
        "z0": "align_z0",
        "bev": "bevel",
        "shl": "shell",
        "ext": "extrude",
        "ins": "inset",
        "subdiv": "subsurf",
        "sub": "cut",
        "int": "intersect",
        "add": "add",
        "mir": "mirror",
    }
    for line in code.splitlines():
        terms = line.split("#")[0].split()
        if not terms:
            continue
        op, *args = terms
        if op == "units":
            expressions.append("units(" + repr(args[0]) + ")")
        elif op == "new":
            name, shape, *values = args
            expressions.append(f"{name} = {shape}(" + ",".join(values) + ")")
        elif op == "del":
            expressions.append("drop(" + repr(args[0]) + ")")
        elif op in aliases:
            name, *values = args
            expressions.append(f"{name} = {name} | {aliases[op]}(" + ",".join(values) + ")")
        else:
            raise ValueError("Unknown compact operation " + op)
    return "\n".join(expressions)


def export_all(workspace, parts, outputs, section):
    # Stage the batch in a private temporary directory. An unsupported format
    # or invalid drawing leaves existing files and the active scene untouched.
    names = [workspace.path(file) for file in outputs]
    if len(names) != len(set(names)):
        raise ValueError("Duplicate output path")
    if any(name.exists() for name in names):
        raise ValueError("Output already exists")
    if not all(name.parent.is_dir() for name in names):
        raise ValueError("Create output directories first")
    with TemporaryDirectory(dir=workspace.root) as td:
        staged = []
        for i, name in enumerate(names):
            work = Path(td) / str(i)
            work.mkdir()
            save(parts, work / name.name, section)
            staged.append(work / name.name)
        for src, dst in zip(staged, names):
            src.rename(dst)


def to_mm(parts, unit):
    factor = UNITS[unit]
    return parts if factor == 1 else {k: v.scale([factor] * 3) for k, v in parts.items()}


def execute(workspace, command, params):
    if command not in COMMANDS:
        raise ValueError(f"Unknown command {command}")
    for key in REQUIRED.get(command, []):
        if not params.get(key):
            raise ValueError(f"{command} requires {key}")
    if command == "spec":
        return SPEC, None
    if command == "checkpoint":
        workspace.snapshots[params["name"]] = workspace.state()
        return {"saved": params["name"]}, None
    if command == "restore":
        target = workspace.snapshots[params["name"]]
        workspace.history.append(workspace.state())
        workspace.restore(target)
    if command == "undo":
        workspace.undo()
    previous = workspace.state()
    edits = len(workspace.history)
    try:
        result = {}
        if "unit" in params:
            workspace.unit = params["unit"]
        if params.get("code"):
            body = params["code"]
            if params.get("dialect") == "compact":
                body = compact(body)
            result["queries"] = workspace.run(body)
        if command in ("inspect", "convert"):
            parts = load(workspace.path(params["input"]), params.get("extrude", 1.0))
        else:
            all_visible = params.get("scene", command in ("parts", "lint", "restore", "undo"))
            if workspace.current is None and command in ("eval", "parts", "restore", "undo"):
                return {**result, "parts": {}}, None
            parts = to_mm(workspace.parts(all_visible, params.get("part")), workspace.unit)
        result["parts"] = {k: stats(v) for k, v in parts.items()}
        result["measurements"] = "mm"
        if command == "lint":
            result["issues"] = audit(parts)
        if params.get("out"):
            export_all(workspace, parts, params["out"], params.get("section"))
            result["files"] = params["out"]
        preview = render(parts) if command == "render" and not params.get("out") else None
        return result, preview
    except Exception:
        workspace.restore(previous)
        del workspace.history[edits:]
        raise


def tool_descriptions():
    return [
        {
            "name": "cad_" + name,
            "description": description,
            "inputSchema": {
                "type": "object",
                "properties": PROPERTIES,
                "additionalProperties": False,
                "required": REQUIRED.get(name, []),
            },
        }
        for name, description in COMMANDS.items()
    ]


def rpc(scene, req):
    if "id" not in req:
        return None
    reply = {"id": req["id"], "jsonrpc": "2.0"}
    method = req.get("method")
    params = req.get("params", {})
    if method == "initialize":
        version = params.get("protocolVersion")
        reply["result"] = {
            "protocolVersion": version
            if version in ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
            else "2025-11-25",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "cutplane-studio", "version": "0.2.0"},
        }
    elif method == "tools/list":
        reply["result"] = {"tools": tool_descriptions()}
    elif method == "ping":
        reply["result"] = {}
    elif method == "tools/call":
        try:
            result, image = execute(
                scene, params["name"].removeprefix("cad_"), params.get("arguments", {})
            )
            content = [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}]
            if image:
                content.append(
                    {
                        "type": "image",
                        "mimeType": "image/png",
                        "data": base64.b64encode(image).decode(),
                    }
                )
            reply["result"] = {"content": content}
        except Exception as exc:
            reply["result"] = {"isError": True, "content": [{"type": "text", "text": str(exc)}]}
    else:
        reply["error"] = {"code": -32601, "message": "Unknown method"}
    return reply


def studio(root):
    session = Scene(root)
    for line in sys.stdin:
        try:
            reply = rpc(session, json.loads(line))
        except (ValueError, TypeError, KeyError, AttributeError):
            reply = {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32600, "message": "Invalid request"},
            }
        if reply:
            print(json.dumps(reply, ensure_ascii=False), flush=True)


def http(root, port):
    class Service(BaseHTTPRequestHandler):
        def do_POST(self):
            if (
                self.path != "/model"
                or self.headers.get("Content-Type", "").split(";")[0] != "application/json"
            ):
                return self.send_error(400)
            if self.headers.get("Origin") or self.headers.get("Host") not in (
                f"localhost:{self.server.server_port}",
                f"127.0.0.1:{self.server.server_port}",
            ):
                return self.send_error(403)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size < 1_000_000:
                    raise ValueError("Invalid request length")
                data = json.loads(self.rfile.read(size))
                op = data.pop("command", "eval")
                # One sandbox per HTTP request, no persistent local files.
                with TemporaryDirectory(dir=root) as td:
                    if "out" in data or "input" in data:
                        raise ValueError("HTTP accepts in-memory recipes only")
                    result, preview = execute(Scene(td), op, data)
                    if preview:
                        result["png"] = base64.b64encode(preview).decode()
                code = 200
            except Exception as exc:
                code, result = 400, {"error": str(exc)}
            raw = json.dumps(result, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

    return HTTPServer(("127.0.0.1", port), Service)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "command",
        choices=["spec", "eval", "lint", "draw", "render", "inspect", "convert", "studio", "http"],
    )
    p.add_argument("file", nargs="?")
    p.add_argument("--root", default=".")
    p.add_argument("--unit", choices=list(UNITS))
    p.add_argument("--out", "-o")
    p.add_argument("--render")
    p.add_argument("--draw")
    p.add_argument("--part")
    p.add_argument("--dialect", choices=["pipe", "compact"], default="pipe")
    p.add_argument("--scene", action="store_true")
    p.add_argument("--section", type=float)
    p.add_argument("--extrude", type=float, default=1)
    p.add_argument("--port", type=int, default=8055)
    args = p.parse_args()
    if args.command == "studio":
        return studio(args.root)
    if args.command == "http":
        with http(args.root, args.port) as server:
            server.serve_forever()
        return
    workspace = Scene(args.root)
    opts = {"dialect": args.dialect, "extrude": args.extrude}
    if args.unit:
        opts["unit"] = args.unit
    if args.part:
        opts["part"] = args.part
    if args.scene:
        opts["scene"] = True
    if args.section is not None:
        opts["section"] = args.section
    if args.command in ("inspect", "convert"):
        opts["input"] = args.file
    elif args.command != "spec":
        opts["code"] = workspace.path(args.file).read_text() if args.file else sys.stdin.read()
    outputs = [x for x in (args.out or "").split(",") if x]
    if args.render:
        outputs.append(args.render)
    if args.draw:
        outputs.append(args.draw)
    if outputs:
        opts["out"] = outputs
    report, png = execute(workspace, args.command, opts)
    if png:
        sys.stdout.buffer.write(png)
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"cutplane: {exc}", file=sys.stderr)
        sys.exit(1)
