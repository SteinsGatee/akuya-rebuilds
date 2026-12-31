#!/usr/bin/env python3
"""Local gateway exposing a scoped catalog over REST and stateless Streamable HTTP MCP."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tomllib
from urllib.parse import urlsplit, parse_qs

from protocols import Fault, dumps
from relay import Relay, preview


def mcp(relay, client, msg):
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return 400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "无效请求"}}
    if "id" not in msg:
        return 202, None
    answer = {"jsonrpc": "2.0", "id": msg["id"]}
    method, params = msg["method"], msg.get("params", {})
    if not isinstance(params, dict):
        answer["error"] = {"code": -32602, "message": "params 应为对象"}
    elif method == "initialize":
        versions = ("2025-11-25", "2025-06-18", "2025-03-26")
        version = params.get("protocolVersion")
        answer["result"] = {"protocolVersion": version if version in versions else versions[0], "capabilities": {"tools": {}, "resources": {}},
                            "serverInfo": {"name": "relay-desk", "version": "1.0.0"}}
    elif method == "ping":
        answer["result"] = {}
    elif method == "resources/list":
        answer["result"] = {"resources":relay.catalog.resources(client)}
    elif method == "resources/read":
        try:
            answer["result"] = {"contents":[relay.catalog.resource(client,params.get("uri"))]}
        except Fault as exc:
            answer["error"] = {"code":-32002,"message":exc.error["detail"]}
    elif method == "tools/list":
        answer["result"] = {"tools": [{"name": item["name"], "inputSchema": item["inputSchema"],
                                         "description": f"{item['description']}（每次 {item['units']} 点）"}
                                        for item in relay.list(client)]}
    elif method == "tools/call":
        try:
            record = relay.call(client, params.get("name"), params.get("arguments", {}))
            answer["result"] = {"content": [{"type": "text", "text": dumps(record)}], "structuredContent": record}
        except Fault as exc:
            if exc.status in (400, 404):
                answer["error"] = {"code": -32602, "message": exc.error["detail"]}
            else:
                answer["result"] = {"isError": True, "content": [{"type": "text", "text": dumps(exc.error)}]}
    else:
        answer["error"] = {"code": -32601, "message": "未知方法"}
    return 200, answer


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # Do not record request targets, headers or arguments.
        pass

    def respond(self, status, body):
        payload = b"" if body is None else dumps(body).encode()
        self.send_response(status)
        if payload:
            self.send_header("Content-Type", "application/json; charset=utf-8")
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        if status == 405:
            self.send_header("Allow", "POST")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def read_body(self):
        if self.headers.get_content_type() != "application/json":
            raise Fault(415, "media_type", "请求应为 application/json")
        try:
            length = int(self.headers.get("Content-Length", ""))
            if length < 1 or length > 65536:
                raise Fault(413, "body_size", "请求应为 1 到 65536 字节")
            body = json.loads(self.rfile.read(length))
            dumps(body)
            return body
        except (ValueError, RecursionError):
            raise Fault(400, "invalid_json", "请求体需要有效的 JSON") from None

    def dispatch(self):
        relay = self.server.relay
        if self.headers.get("Origin") is not None:
            raise Fault(403, "origin", "仅供本机非浏览器客户端使用")
        client = relay.authenticate(self.headers.get("Authorization"))
        path = urlsplit(self.path)
        if self.command == "GET":
            if path.path == "/mcp":
                return 405, None
            if path.path == "/v1/skills":
                return 200, {"skills":relay.catalog.list(client,parse_qs(path.query).get("q",[""])[0])}
            if path.path.startswith("/v1/skills/"):
                return 200, relay.catalog.get(client,path.path.removeprefix("/v1/skills/"))
            if path.path == "/v1/local-grants":
                return 200, relay.catalog.grants(client)
            if path.path == "/v1/tools":
                q = parse_qs(path.query).get("q", [""])[0]
                return 200, {"tools": relay.list(client, q)}
            if path.path == "/v1/calls":
                return 200, {"calls":relay.ledger.recent(client)}
            if path.path.startswith("/v1/tools/"):
                name = path.path.removeprefix("/v1/tools/")
                relay.resolve(client,name)
                return 200, next(t for t in relay.list(client) if t["name"] == name)
            if path.path == "/v1/usage":
                return 200, relay.usage(client)
        elif self.command == "POST":
            if path.path == "/mcp":
                return mcp(relay, client, self.read_body())
            if path.path.startswith("/v1/call/"):
                return 200, relay.call(client, path.path.removeprefix("/v1/call/"), self.read_body())
        raise Fault(404, "not_found", "接口不存在")

    def do_GET(self):
        try:
            result = self.dispatch()
        except Fault as error:
            result = error.status, {"error": error.error}
        except Exception:
            result = 500, {"error": {"code": "internal", "detail": "内部错误，请检查服务和数据库"}}
        self.respond(*result)

    do_POST = do_GET


def server(relay, port):
    app = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    app.relay = relay
    return app


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("config", type=Path)
    cli.add_argument("--discover",action="store_true",help="仅显示发现的供应方操作，不调用业务工具")
    options = cli.parse_args()
    try:
        config = tomllib.loads(options.config.read_text(encoding="utf-8"))
        if options.discover:
            print(json.dumps(preview(config),ensure_ascii=False,indent=2))
            raise SystemExit(0)
        relay = Relay(config, options.config.parent / "usage.sqlite")
        with server(relay, config.get("port", 4180)) as app:
            print(f"Relay Desk  http://127.0.0.1:{app.server_port}/mcp", flush=True)
            app.serve_forever()
    except KeyboardInterrupt:
        pass
    except (OSError, KeyError, TypeError, ValueError, Fault) as exc:
        cli.error(str(exc))
