"""Independent local MCP and OpenAPI implementations for exercising discovery and routing."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading
from urllib.parse import parse_qs, unquote, urlsplit


SKU = {"type":"string","minLength":1}
QUERY = {"type":"object","properties":{"sku":SKU},"required":["sku"],"additionalProperties":False}
LINES = {"type":"array","minItems":1,"items":{"type":"object","properties":{
    "sku":SKU,"qty":{"type":"integer","minimum":1}},"required":["sku","qty"],"additionalProperties":False}}
BODY = {"type":"object","properties":{"lines":LINES},"required":["lines"],"additionalProperties":False}
DOC = {
    "openapi":"3.1.0", "info":{"title":"Paper stock","version":"1.0.0"},
    "components":{"schemas":{"Order":BODY}},
    "paths":{
        "/stock":{"get":{"operationId":"stock","summary":"按货号查询纸品库存","parameters":[
            {"name":"sku","in":"query","required":True,"schema":SKU}],"responses":{"200":{"description":"库存"}}}},
        "/orders/{warehouse}":{"post":{"operationId":"dispatch","summary":"计算仓库发货件数",
            "parameters":[{"in":"path","name":"warehouse","required":True,"schema":{"type":"string"}},
                          {"in":"query","name":"rush","schema":{"type":"boolean"}}],
            "requestBody":{"required":True,"content":{"application/json":{"schema":{"$ref":"#/components/schemas/Order"}}}},
            "responses":{"200":{"description":"发货数量"}}}}
    }
}


class Local(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def send(self,data,*,session=None,stream=False):
        raw = json.dumps(data,ensure_ascii=False)
        self.send_response(200)
        if stream:
            self.send_header("Content-Type","text/event-stream")
            raw = ': ping\n\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: '+raw+'\n\n'
        else:
            self.send_header("Content-Type","application/json")
        if session:
            self.send_header("Mcp-Session-Id",session)
        self.end_headers()
        self.wfile.write(raw.encode())

    def body(self):
        return json.loads(self.rfile.read(int(self.headers["Content-Length"])))


class Book(Local):
    def do_POST(self):
        if self.path != "/mcp" or self.headers.get("Authorization") != "Bearer "+self.server.key:
            return self.send_error(401)
        req = self.body()
        method = req["method"]
        params = req["params"]
        self.server.calls.append(method)
        if method == "initialize":
            return self.send({"jsonrpc":"2.0","id":req["id"],"result":{
                "protocolVersion":"2025-06-18","serverInfo":{"name":"book","version":"1.0"},"capabilities":{"tools":{}}}},
                session="book-session")
        if self.headers.get("Mcp-Session-Id") != "book-session" or self.headers.get("MCP-Protocol-Version") != "2025-06-18":
            return self.send_error(400)
        if method == "notifications/initialized":
            self.send_response(202)
            self.end_headers()
            return
        if method == "tools/list":
            if params.get("cursor")=="page-2":
                answer = {"tools":[{"name":"reserve","description":"预估备货数量","inputSchema":BODY},
                                   {"name":"private","description":"内部工具","inputSchema":QUERY}]}
            else:
                answer = {"tools":[{"name":"stock","description":"按货号查询库房数量","inputSchema":QUERY}],
                          "nextCursor":"page-2"}
        elif method == "tools/call":
            args = params["arguments"]
            if params["name"]=="stock" and args["sku"]=="outage":
                answer = {"isError":True,"content":[{"type":"text","text":"private supplier log"}]}
            elif params["name"]=="stock":
                answer = {"structuredContent":{"sku":args["sku"],"count":13},"content":[]}
            elif params["name"]=="reserve":
                answer = {"structuredContent":{"pieces":sum(item["qty"] for item in args["lines"])},"content":[]}
            else:
                return self.send_error(404)
        else:
            return self.send_error(400)
        self.send({"jsonrpc":"2.0","id":req["id"],"result":answer},stream=method=="tools/call")


class Market(Local):
    def do_GET(self):
        if self.headers.get("X-Api-Key") != self.server.key or self.headers.get("Authorization"):
            return self.send_error(401)
        parsed = urlsplit(self.path)
        self.server.calls.append(self.path)
        if parsed.path == "/openapi.json":
            return self.send(DOC)
        if parsed.path == "/stock":
            sku = parse_qs(parsed.query)["sku"][0]
            if sku == "outage":
                return self.send_error(503)
            return self.send({"sku":sku,"count":9})
        self.send_error(404)

    def do_POST(self):
        if self.headers.get("X-Api-Key") != self.server.key:
            return self.send_error(401)
        parsed = urlsplit(self.path)
        self.server.calls.append(self.path)
        if parsed.path.startswith("/orders/"):
            return self.send({"warehouse":unquote(parsed.path.split("/")[-1]),
                              "rush":parse_qs(parsed.query).get("rush")==["true"],
                              "pieces":sum(line["qty"] for line in self.body()["lines"])})
        self.send_error(404)


def example_server(handler, key, port):
    instance = ThreadingHTTPServer(("127.0.0.1",port),handler)
    instance.key,instance.calls = key,[]
    return instance


if __name__ == "__main__":
    with example_server(Book,os.environ["BOOK_KEY"],4191) as book, example_server(Market,os.environ["MARKET_KEY"],4192) as market:
        threading.Thread(target=book.serve_forever,daemon=True).start()
        print("本机服务已启动，MCP 4191，OpenAPI 4192",flush=True)
        try:
            market.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            book.shutdown()
