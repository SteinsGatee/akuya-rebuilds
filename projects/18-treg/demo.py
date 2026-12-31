"""Run the complete, offline stock → delivery quote → usage example."""
from contextlib import ExitStack
from http.server import ThreadingHTTPServer
from pathlib import Path
import secrets
import tempfile
import threading
import tomllib

from client import request
from examples.providers import Stockroom, Freight
from gateway import server
from relay import Relay


def demo():
    root = Path(__file__).resolve().parent
    config = tomllib.loads((root / "examples/desk.toml").read_text(encoding="utf-8"))
    env = {name: secrets.token_urlsafe(24) for name in ("DESK_TOKEN", "GUEST_TOKEN", "STOCKROOM_KEY")}
    with ExitStack() as stack:
        folder = stack.enter_context(tempfile.TemporaryDirectory())

        def start(app):
            stack.enter_context(app)
            threading.Thread(target=app.serve_forever, kwargs={"poll_interval":0.05}, daemon=True).start()
            stack.callback(app.shutdown)
            return app.server_port

        for name, handler in (("stockroom", Stockroom), ("freight", Freight)):
            app = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            if name == "stockroom":
                app.key = env["STOCKROOM_KEY"]
            port = start(app)
            config["providers"][name]["base"] = f"http://127.0.0.1:{port}"
        port = start(server(Relay(config, Path(folder) / "usage.sqlite", env), 0))
        buyer = env["DESK_TOKEN"]
        print("访客可用工具", [x["name"] for x in request(port, env["GUEST_TOKEN"], "/v1/tools")["tools"]])
        item = request(port, buyer, "/v1/call/check_stock", {"sku":"A-10"})["data"]
        print(f"{item['sku']} 库存 {item['count']} 件，每件 {item['grams']} 克")
        quote = request(port, buyer, "/v1/call/quote_delivery", {"grams":item["grams"]*3, "speed":"regular"})["data"]
        print(f"寄 3 件，预计 {quote['days']} 天，运费 {quote['fee_cents']/100:.2f} 元")
        usage = request(port, buyer, "/v1/usage")
        print(f"今日剩余 {usage['remaining']}/{usage['dailyUnits']} 点")


if __name__ == "__main__":
    demo()
