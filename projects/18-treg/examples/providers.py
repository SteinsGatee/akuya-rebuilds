"""Two local example providers. No external API or purchases are involved."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading
from urllib.parse import urlsplit, parse_qs


class JsonAPI(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, status=200):
        raw = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class Stockroom(JsonAPI):
    def do_GET(self):
        if self.headers.get("Authorization") != "Bearer " + self.server.key:
            return self.reply({"error": "requires stockroom key"}, 401)
        path = urlsplit(self.path)
        if path.path != "/stock":
            return self.reply({}, 404)
        catalog = {"A-10": (18, 350), "B-20": (4, 1300)}
        sku = parse_qs(path.query).get("sku", [""])[0]
        count, grams = catalog.get(sku, (0, None))
        self.reply({"sku": sku, "count": count, "grams": grams})


class Freight(JsonAPI):
    def do_POST(self):
        if self.path != "/quote":
            return self.reply({}, 404)
        info = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        extra_kilos = (info["grams"] - 1) // 1000
        rush = info["speed"] == "express"
        self.reply({"fee_cents": (1300 if rush else 800) + extra_kilos * (450 if rush else 250),
                    "days": 1 if rush else 3})


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 4181), Stockroom) as store, \
            ThreadingHTTPServer(("127.0.0.1", 4182), Freight) as ship:
        store.key = os.environ["STOCKROOM_KEY"]
        threading.Thread(target=store.serve_forever, daemon=True).start()
        print("库存与运费示例服务已在本机 4181、4182 端口启动", flush=True)
        try:
            ship.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            store.shutdown()
