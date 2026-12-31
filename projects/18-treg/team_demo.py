"""A temporary local publishing and installation exercise, with synthetic data only."""

from contextlib import ExitStack
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import tomllib

from examples.providers import Stockroom
from gateway import server
from relay import Relay


def demo():
    source = Path(__file__).resolve().parent
    config = tomllib.loads((source / "examples/team.toml").read_text(encoding="utf-8"))
    keys = {name: secrets.token_urlsafe(24) for name in ("DESK_TOKEN", "GUEST_TOKEN", "STOCKROOM_KEY")}
    with ExitStack() as stack:
        root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        for folder in ("skills", "workstation"):
            shutil.copytree(source / "examples" / folder, root / folder)

        def start(app):
            stack.enter_context(app)
            threading.Thread(target=app.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
            stack.callback(app.shutdown)
            return app.server_port

        stock = ThreadingHTTPServer(("127.0.0.1", 0), Stockroom)
        stock.key = keys["STOCKROOM_KEY"]
        config["providers"]["stockroom"]["base"] = f"http://127.0.0.1:{start(stock)}"
        port = start(server(Relay(config, root / "usage.sqlite", keys), 0))

        def client(*args, guest=False):
            env = {"DESK_TOKEN": keys["GUEST_TOKEN" if guest else "DESK_TOKEN"], "LANG": "C.UTF-8"}
            raw = subprocess.check_output(
                [sys.executable, source / "client.py", "--port", str(port), *args], env=env, cwd=root
            )
            return json.loads(raw)

        print("访客可见", [s["name"] for s in client("skills", guest=True)["skills"]])
        print("发货员可见", [s["name"] for s in client("skills")["skills"]])
        result = client("install", "pack-order", "pack-order")
        print("安装文件", result["files"])
        item = client("call", "check_stock", "@pack-order/examples/stock.json")["data"]
        print(item["sku"], "库存", item["count"], "件")
        order = json.loads((root / "pack-order/examples/box.json").read_text())
        if item["count"] < order["pieces"]:
            raise ValueError("库存不足")
        registry = "workstation/registry.toml"
        receipt = client("run", registry, "count-boxes", "@pack-order/examples/box.json")
        quote = receipt["data"]
        print(
            f"装 {order['pieces']} 件，需 {quote['boxes']} 箱，最后一箱 {quote['last']} 件，余 {quote['space']} 个空位"
        )
        log = client("runs", registry)
        print(
            "本机记录", log[0]["tool"], log[0]["state"], "与本次调用对应", log[0]["trace"] == receipt["trace"]
        )


if __name__ == "__main__":
    demo()
