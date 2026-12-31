from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import tomllib
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from examples.providers import Freight, Stockroom, JsonAPI
from gateway import server
from relay import Relay


class Diagnostics(JsonAPI):
    def do_GET(self):
        self.server.hits.append(self.path)
        if self.path == "/error":
            self.reply({"message": "upstream-internal-error"}, 503)
        elif self.path == "/echo":
            self.reply({"echo":self.headers.get("Authorization")})
        elif self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "/sensitive")
            self.end_headers()
        elif self.path == "/invalid":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"not-json")
        else:
            time.sleep(0.08)
            self.reply({"ok": True})


class TestRelay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = {"DESK_TOKEN":"client-buyer-example", "GUEST_TOKEN":"client-guest-example",
                   "STOCKROOM_KEY":"provider-private-example"}
        cls.configuration = tomllib.loads(Path("examples/desk.toml").read_text())
        for name, handler in (("stockroom", Stockroom), ("freight", Freight), ("diag", Diagnostics)):
            app = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            app.key = cls.env["STOCKROOM_KEY"]
            app.hits = []
            if name == "diag":
                cls.diag = app
                cls.configuration["providers"][name] = {"token_env":"STOCKROOM_KEY"}
            cls.configuration["providers"][name]["base"] = f"http://127.0.0.1:{app.server_port}"
            cls.addClassCleanup(app.server_close)
            cls.addClassCleanup(app.shutdown)
            threading.Thread(target=app.serve_forever, daemon=True).start()
        for name in ("error", "echo", "redirect", "invalid", "slow"):
            cls.configuration["tools"][name] = {
                "provider": "diag", "path": "/" + name, "method":"GET", "units":4, "description":"本机测试"
            }
            cls.configuration["clients"]["buyer"]["allow"].append(name)

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="relay-")
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "usage.sqlite"
        self.config = deepcopy(self.configuration)
        self.config["clients"]["buyer"]["daily_units"] = 5
        self.relay = Relay(self.config, self.db, self.env)
        self.app = server(self.relay, 0)
        self.addCleanup(self.app.server_close)
        self.addCleanup(self.app.shutdown)
        threading.Thread(target=self.app.serve_forever, kwargs={"poll_interval":0.04}, daemon=True).start()
        self.diag.hits.clear()

    def http(self, path, data=None, token="DESK_TOKEN", status=200, extra=None):
        url = f"http://127.0.0.1:{self.app.server_port}" + path
        headers = {"Content-Type":"application/json", **(extra or {})}
        if token:
            headers["Authorization"] = "Bearer " + self.env[token]
        raw = data if type(data) is bytes or data is None else json.dumps(data).encode()
        try:
            reply = urlopen(Request(url, data=raw, headers=headers), timeout=5)
        except HTTPError as e:
            reply = e
        with reply:
            value = reply.read()
            if status:
                self.assertEqual(reply.status, status, value)
            for secret in self.env.values():
                self.assertNotIn(secret.encode(), value)
            return json.loads(value) if value else None

    def test_scoped_catalog_and_search(self):
        self.http("/v1/tools", token=None, status=401)
        self.http("/v1/tools", token="STOCKROOM_KEY", status=401)
        self.http("/v1/tools", extra={"Origin":"https://external.example"}, status=403)
        guest = self.http("/v1/tools", token="GUEST_TOKEN")
        self.assertEqual([t["name"] for t in guest["tools"]], ["check_stock"])
        result = self.http("/v1/tools?q=quote+delivery")
        self.assertEqual([i["name"] for i in result["tools"]], ["quote_delivery"])
        self.http("/v1/call/quote_delivery", {}, token="GUEST_TOKEN", status=404)

    def test_real_get_post_and_persistence(self):
        stock = self.http("/v1/call/check_stock", {"sku":"A-10"})
        self.assertEqual(stock["data"]["count"], 18)
        quote = self.http("/v1/call/quote_delivery", {"grams":stock["data"]["grams"]*3,"speed":"regular"})
        self.assertEqual(quote["data"]["fee_cents"],1050)
        usage = Relay(self.config,self.db,self.env).usage("buyer")
        self.assertEqual(usage["remaining"],1)
        self.assertEqual(self.http("/v1/usage", token="GUEST_TOKEN")["remaining"],10)
        self.http("/v1/call/quote_delivery", {"grams":100,"speed":"express"}, status=429)
        with closing(sqlite3.connect(self.db)) as db:
            history = str(db.execute("SELECT * FROM calls").fetchall())
            self.assertNotIn("A-10",history)
            self.assertIn(stock["trace"],history)

    def test_validation_occurs_before_billing(self):
        for sample in ({"grams":True, "speed":"regular"}, {"grams":0,"speed":"express"},
                       {"speed":"regular"}, {"grams":1,"speed":"fastest"},
                       {"grams":90,"speed":"regular","url":"https://arbitrary.example"}):
            self.http("/v1/call/quote_delivery", sample, status=400)
        self.http("/v1/call/check_stock", b"not json", status=400)
        self.http("/v1/call/check_stock", b"NaN", status=400)
        self.http("/v1/call/check_stock", b"x"*65537, status=413)
        self.assertEqual(self.http("/v1/usage")["groups"],[])

    def test_defensive_errors_and_no_redirects(self):
        for action, code in (("error","provider_http"),("echo","secret_in_response"),
                             ("redirect","provider_http"),("invalid","provider_json")):
            value = self.http("/v1/call/"+action, {}, status=502)
            self.assertEqual(value["error"]["code"],code)
            self.assertIn("trace",value["error"])
            self.assertNotIn("upstream-internal-error",str(value))
        self.assertNotIn("/sensitive",self.diag.hits)
        self.assertEqual(self.http("/v1/usage")["remaining"],5)

    def test_parallel_budget_is_reserved_before_dispatch(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _:self.http("/v1/call/slow", {}, status=None), range(6)))
        self.assertEqual(sum("data" in item for item in results), 1)
        self.assertEqual(sum(item.get("error",{}).get("code") == "budget_exhausted" for item in results), 5)
        self.assertEqual(self.diag.hits,["/slow"])

    def test_mcp_handshake_list_call_and_budget(self):
        def rpc(method, params=None, id=1):
            packet = {"jsonrpc":"2.0", "method":method, "params":params or {}}
            if id is not None:
                packet["id"] = id
            return self.http("/mcp",packet,status=202 if id is None else 200)
        self.assertEqual(rpc("initialize", {"protocolVersion":"2025-06-18"})["result"]["protocolVersion"], "2025-06-18")
        self.assertIsNone(rpc("notifications/initialized",id=None))
        self.assertTrue(rpc("tools/list")["result"]["tools"])
        self.assertEqual(rpc("tools/call",{"name":"other"})["error"]["code"], -32602)
        call = {"name":"quote_delivery","arguments":{"grams":1500,"speed":"regular"}}
        success = rpc("tools/call",call,id=7)
        self.assertEqual(success["id"],7)
        self.assertEqual(success["result"]["structuredContent"]["data"]["fee_cents"],1050)
        self.assertTrue(rpc("tools/call",call)["result"]["isError"])
        self.http("/mcp",status=405)

    def test_rejects_unsafe_config(self):
        for expression, replacement in [
            (("providers","freight","base"), "http://example.com"),
            (("clients","guest","token_env"), "DESK_TOKEN"),
            (("clients","guest","allow"), ["undefined"]),
            (("tools","quote_delivery","units"), -1),
            (("tools","quote_delivery","method"), "CONNECT")
        ]:
            config = deepcopy(self.config)
            group, key, prop = expression
            config[group][key][prop] = replacement
            with self.assertRaises(ValueError):
                Relay(config,self.db,self.env)


if __name__ == "__main__":
    unittest.main()
