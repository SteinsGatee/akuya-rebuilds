"""JSON-RPC stdio tools for a local folder of video projects."""

import argparse
import json
from pathlib import Path
import sys

from batch import arguments, discover, local
from clip import inspect, run
from styles import PROFILES

STRING = {"type": "string"}
JOB = {"source": STRING, "output": STRING, "subs": STRING, "find": STRING, "reference": STRING,
       "length": {"type": "integer", "minimum": 1, "maximum": 600},
       "count": {"type": "integer", "minimum": 1, "maximum": 100},
       "keyword": {"type": "array", "items": STRING},
       "start": {"type": "number"}, "end": {"type": "number"}, "chapter": {"type": "integer"}}
TOOLS = [
    ("clip_sources", "列出工作目录的录像及同名字幕", {}, []),
    ("clip_probe", "检查文件时长、章节、画幅和音轨", {"source": STRING}, ["source"]),
    ("clip_analyze", "分析高光，写入可编辑工程", JOB, ["source", "output"]),
    ("clip_render", "根据工程生成 MP4 片段、封面与合辑",
     {"source": STRING, "output": STRING, "plan": STRING, "style": {"enum": list(PROFILES)},
      "layout": {"enum": ["original", "portrait", "square", "split"]}, "follow": {"enum": ["motion", "face"]}},
     ["source", "plan", "output"]),
    ("clip_results", "列出工程输出文件", {"output": STRING}, ["output"]),
]


def call(root, tool, args):
    spec = next((t for t in TOOLS if t[0] == tool), None)
    if not spec or not isinstance(args, dict) or set(args)-spec[2].keys() or not set(spec[3]) <= args.keys():
        raise ValueError("请检查工具名和输入。")
    if tool == "clip_sources":
        return discover(root)
    if tool == "clip_probe":
        return inspect(local(root, args["source"]))
    output = (root / args["output"]).resolve()
    if not output.is_relative_to(root) or output == root:
        raise ValueError("输出需位于工作目录内的子目录。")
    if tool == "clip_results":
        return [p.name for p in sorted(output.iterdir()) if p.is_file()]
    job = {k: v for k, v in args.items() if k != "output"}
    job["analyze"] = tool == "clip_analyze"
    project = run(arguments(job, root, output, offline=True))
    return {"path": args["output"], "clips": project["clips"]}


def handle(root, req):
    if not isinstance(req, dict) or req.get("jsonrpc") != "2.0":
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
    if "id" not in req:
        return None
    method = req.get("method")
    response = {"jsonrpc": "2.0", "id": req["id"]}
    if method == "initialize":
        result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
                  "serverInfo": {"name": "clip-desk", "version": "2.0.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": [{"name": name, "description": text, "inputSchema": {
            "type": "object", "properties": props, "required": required, "additionalProperties": False,
        }} for name, text, props, required in TOOLS]}
    elif method == "tools/call":
        try:
            request = req["params"]
            value = call(root, request["name"], request.get("arguments", {}))
            result = {"content": [{"type": "text", "text": json.dumps(value, ensure_ascii=False)}]}
        except Exception as exc:
            result = {"isError": True, "content": [{"type": "text", "text": str(exc)}]}
    else:
        return {**response, "error": {"code": -32601, "message": "Unknown method"}}
    return {**response, "result": result}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    root = parser.parse_args().root.resolve(strict=True)
    for line in sys.stdin:
        try:
            message = handle(root, json.loads(line))
        except json.JSONDecodeError:
            message = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        if message is not None:
            print(json.dumps(message, ensure_ascii=False), flush=True)
