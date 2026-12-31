"""Small Streamable HTTP client for Stitch MCP. Nothing is sent by the unpack command."""
import argparse
import base64
import json
import os
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, HTTPRedirectHandler

VERSIONS = ("2025-06-18", "2025-11-25", "2025-03-26")
LIMIT = 32 * 1024 * 1024


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def event_response(stream, ident):
    data, total = [], 0
    for raw in stream:
        total += len(raw)
        if total > LIMIT:
            raise ValueError("SSE 消息过大")
        line = raw.decode("utf-8").rstrip("\r\n")
        if line.startswith("data:"):
            data.append(line[5:].lstrip(" "))
        elif not line and data:
            packet = json.loads("\n".join(data))
            data.clear()
            if packet.get("id") == ident:
                return packet
    raise ValueError("事件流结束前未收到本次请求的结果")


class Client:
    def __init__(self, key, endpoint="https://stitch.googleapis.com/mcp"):
        if not key:
            raise ValueError("请先设置 STITCH_API_KEY")
        self.endpoint = endpoint
        self.headers = {"X-Goog-Api-Key": key, "Content-Type": "application/json",
                        "Accept": "application/json, text/event-stream"}
        self.seq = 0
        self.http = build_opener(NoRedirect())

    def send(self, method, params, notify=False):
        body = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notify:
            self.seq += 1
            body["id"] = self.seq
        request = Request(self.endpoint, json.dumps(body).encode(), self.headers)
        try:
            with self.http.open(request, timeout=300) as response:
                if notify:
                    return
                if method == "initialize" and response.headers.get("Mcp-Session-Id"):
                    self.headers["Mcp-Session-Id"] = response.headers["Mcp-Session-Id"]
                if response.headers.get_content_type() == "text/event-stream":
                    message = event_response(response, self.seq)
                else:
                    raw = response.read(LIMIT + 1)
                    if len(raw) > LIMIT:
                        raise ValueError("MCP 响应过大")
                    message = json.loads(raw)
        except HTTPError as e:
            raise ValueError(f"{method} 返回 HTTP {e.code}") from None
        except (TimeoutError, URLError):
            raise ValueError(f"{method} 连接失败，请先检查项目中是否已有结果") from None
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0" or message.get("id") != self.seq:
            raise ValueError("响应与请求不匹配")
        if "error" in message:
            error = message["error"]
            raise ValueError(f"{method} 错误 {error.get('code')} · {error.get('message', '')}")
        if "result" not in message:
            raise ValueError("MCP 响应缺少 result")
        return message["result"]

    def connect(self):
        result = self.send("initialize", {"protocolVersion": VERSIONS[0],
                           "clientInfo": {"name": "screen-workshop", "version": "1.0.0"}, "capabilities": {}})
        if result.get("protocolVersion") not in VERSIONS:
            raise ValueError("服务端要求的 MCP 版本不受支持")
        self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        self.send("notifications/initialized", {}, notify=True)

    def tools(self):
        seen, params, tools = set(), {}, []
        while True:
            page = self.send("tools/list", params)
            tools.extend(page["tools"])
            cursor = page.get("nextCursor")
            if not cursor:
                return tools
            if cursor in seen:
                raise ValueError("工具列表的分页游标重复")
            seen.add(cursor)
            params = {"cursor": cursor}

    def call(self, request):
        if not isinstance(request, dict) or not isinstance(request.get("arguments"), dict) or not isinstance(request.get("name"), str):
            raise ValueError("请求需要 name 与 arguments")
        tool = next((t for t in self.tools() if t["name"] == request["name"]), None)
        if tool is None:
            raise ValueError("当前端点没有该工具，请先查看 tools")
        schema = tool.get("inputSchema", {})
        args = request["arguments"]
        for key in schema.get("required", []):
            if key not in args:
                raise ValueError("缺少参数 " + key)
        if schema.get("additionalProperties") is False and set(args) - set(schema.get("properties", {})):
            raise ValueError("包含当前工具未声明的参数")
        result = self.send("tools/call", {"name": tool["name"], "arguments": args})
        if result.get("isError"):
            messages = [item["text"] for item in result.get("content", []) if item.get("type") == "text"]
            raise ValueError("Stitch 返回错误 · " + " ".join(messages)[:600])
        return result


def assets(item):
    """Read MCP content blocks and Stitch's file_get / download_file envelopes."""
    if isinstance(item, list):
        for part in item:
            yield from assets(part)
        return
    if not isinstance(item, dict):
        return
    if "resource" in item:
        yield from assets(item["resource"])
        return
    if "files" in item:
        yield from assets(item["files"])
        return
    text = item.get("text", item.get("content", item.get("html")))
    mime = item.get("mimeType", "").split(";")[0].strip()
    if isinstance(text, str):
        if mime == "text/css" or str(item.get("path", "")).endswith(".css"):
            yield "css", text.encode("utf-8")
        elif mime == "text/html" or str(item.get("path", "")).endswith(".html") or (
            text.lstrip().lower().startswith(("<!doctype html", "<html"))
        ):
            yield "html", text.encode("utf-8")
        elif text.lstrip().startswith(("{", "[")):
            try:
                nested = json.loads(text)
            except ValueError:
                return
            yield from assets(nested)
        return
    if isinstance(item.get("image"), str):
        data = base64.b64decode(item["image"], validate=True)
        if data.startswith(b"\\x89PNG\\r\\n\\x1a\\n"):
            yield "png", data
        elif data.startswith(b"\\xff\\xd8"):
            yield "jpg", data
        elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            yield "webp", data
        return
    extensions = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "text/html": "html", "text/css": "css"}
    if mime in extensions:
        data = base64.b64decode(item.get("blob", item.get("data", "")), validate=True)
        if data:
            yield extensions[mime], data


def unpack(result, output):
    """Never follow a URL or use a path supplied by an external tool."""
    if not isinstance(result, dict):
        raise ValueError("需要 MCP 工具返回的对象")
    # Some servers provide the same file as structured data and as a JSON text block.
    files = list(dict.fromkeys(assets([result.get("structuredContent"), result.get("content")])))
    if not files:
        raise ValueError("此结果中没有内嵌 HTML 或图片，请用当前端点的文件读取工具取得内容")
    output.mkdir()
    names = []
    for i, (extension, data) in enumerate(files, 1):
        name = f"screen-{i}.{extension}"
        (output / name).write_bytes(data)
        names.append(name)
    return names


def batch(client, requests, output):
    """Execute one approved, ordered plan. Persist each response before advancing."""
    if not isinstance(requests,list) or not requests:
        raise ValueError("批次需要非空调用列表")
    for request in requests:
        if not isinstance(request,dict) or request.get("arguments",{}).get("projectId") in (None,"draft","demo123"):
            raise ValueError("请替换为自己已确认的项目 ID")
    if len({r["arguments"]["projectId"] for r in requests}) != 1:
        raise ValueError("每批只能操作一个已确认的项目")
    output.mkdir()
    files=[]
    for index,request in enumerate(requests,1):
        result = client.call(request)
        target = output / f"result-{index:02}.json"
        target.write_text(json.dumps(result,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        files.append(target.name)
    return files


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--api", choices=("v1", "v2"), help="显式选择 Stitch MCP 端点版本")
    subs = cli.add_subparsers(dest="mode", required=True)
    subs.add_parser("tools")
    subs.add_parser("call").add_argument("request", type=Path)
    sequence = subs.add_parser("batch")
    sequence.add_argument("plan",type=Path)
    sequence.add_argument("output",type=Path)
    save = subs.add_parser("unpack")
    save.add_argument("result", type=Path)
    save.add_argument("output", type=Path)
    args = cli.parse_args()
    key = os.getenv("STITCH_API_KEY")
    try:
        if args.mode == "unpack":
            value = unpack(json.loads(args.result.read_text(encoding="utf-8")), args.output)
        else:
            endpoint = "https://stitch.googleapis.com/mcp" + ("/" + args.api if args.api else "")
            request = json.loads(args.request.read_text(encoding="utf-8")) if args.mode == "call" else None
            client = Client(key, endpoint)
            client.connect()
            if args.mode == "batch":
                value = batch(client,json.loads(args.plan.read_text(encoding="utf-8")),args.output)
            else:
                value = client.tools() if args.mode == "tools" else client.call(request)
        result = json.dumps(value, ensure_ascii=False, indent=2)
        print(result)
    except (OSError, ValueError, KeyError) as exc:
        message = str(exc)
        cli.error(message.replace(key, "[hidden]") if key else message)


if __name__ == "__main__":
    main()
