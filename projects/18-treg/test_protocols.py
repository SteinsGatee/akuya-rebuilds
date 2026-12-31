from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
import secrets
import tempfile
import threading
import tomllib
import unittest

from client import request
from examples.network import Book, Market, example_server
from gateway import server
from protocols import Fault
from relay import Relay, preview


class Protocols(unittest.TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.env = {name:secrets.token_urlsafe(24) for name in ["BOOK_KEY","MARKET_KEY","GUEST_TOKEN","DESK_TOKEN"]}
        self.config = tomllib.loads(Path("examples/network.toml").read_text())
        self.book = self.start(example_server(Book,self.env["BOOK_KEY"],0))
        self.market = self.start(example_server(Market,self.env["MARKET_KEY"],0))
        self.config["providers"]["book"]["base"] = f"http://127.0.0.1:{self.book.server_port}/mcp"
        self.config["providers"]["market"]["base"] = f"http://127.0.0.1:{self.market.server_port}"
        self.relay = Relay(self.config,self.root/"usage.sqlite",self.env)

    def start(self,app):
        self.stack.enter_context(app)
        threading.Thread(target=app.serve_forever,kwargs={"poll_interval":.03},daemon=True).start()
        self.stack.callback(app.shutdown)
        return app

    def test_discovery_pages_and_explicit_opt_in(self):
        result = preview(self.config,self.env)
        self.assertEqual(set(result["market"]),{"stock","dispatch"})
        self.assertEqual(set(result["book"]),{"stock","reserve","private"})
        self.assertNotIn("book__private",self.relay.tools)
        self.assertNotIn("tools/call",self.book.calls)
        self.assertEqual(self.book.calls.count("tools/list"),4)
        self.config["providers"]["book"]["publish"]["other"]=1
        with self.assertRaisesRegex(ValueError,"未提供"):
            Relay(self.config,self.root/"other.sqlite",self.env)

    def test_routing_per_member_headers_receipts_and_cli_endpoints(self):
        app = self.start(server(self.relay,0))
        def api(path,data=None,token="DESK_TOKEN"):
            return request(app.server_port,self.env[token],path,data)
        info = api("/v1/tools/stock")
        self.assertEqual(info["target"],"market__stock")
        self.assertEqual(info["units"],1)
        manager = api("/v1/call/stock",{"sku":"纸卡 #3"})
        self.assertEqual(manager["data"],{"sku":"纸卡 #3","count":9})
        self.assertEqual(manager["provider"],"market")
        helper = api("/v1/call/stock",{"sku":"B-2"},"GUEST_TOKEN")
        self.assertEqual(helper["units"],2)
        self.assertEqual(helper["target"],"book__stock")
        self.assertEqual(helper["data"]["count"],13)
        history = api("/v1/calls")["calls"]
        self.assertEqual([x["trace"] for x in history],[manager["trace"]])
        self.assertNotIn("纸卡",str(history))

    def test_path_query_json_and_preflight_validation(self):
        shipment = {"warehouse":"东京 1","rush":True,"body":{"lines":[{"sku":"A","qty":2},{"sku":"B","qty":1}]}}
        bad = {**shipment,"body":{"lines":[{"sku":"X","qty":False}]}}
        with self.assertRaises(Fault) as invalid:
            self.relay.call("manager","market__dispatch",bad)
        self.assertIn("lines[0].qty",str(invalid.exception))
        self.assertEqual(self.relay.usage("manager")["groups"],[])
        with self.assertRaisesRegex(Fault,"路径"):
            self.relay.call("manager","market__dispatch",{**shipment,"warehouse":"../other"})
        reply = self.relay.call("manager","market__dispatch",shipment)
        self.assertEqual(reply["data"],{"warehouse":"东京 1","rush":True,"pieces":3})
        reserve = self.relay.call("manager","book__reserve",shipment["body"])
        self.assertEqual(reserve["data"],{"pieces":3})

    def test_failed_selection_does_not_invoke_a_second_provider(self):
        with self.assertRaises(Fault):
            self.relay.call("manager","stock",{"sku":"outage"})
        self.assertNotIn("tools/call",self.book.calls)
        with self.assertRaises(Fault) as failed:
            self.relay.call("helper","stock",{"sku":"outage"})
        self.assertEqual(failed.exception.error["code"],"mcp_tool")
        self.assertNotIn("private supplier log",str(failed.exception))
        self.assertEqual(self.relay.usage("manager")["remaining"],7)
        self.assertEqual(self.relay.usage("helper")["remaining"],5)

    def test_shared_budget_race_and_policy_validation(self):
        self.config["teams"]["shop"]["daily_units"]=2
        service = Relay(self.config,self.root/"new.sqlite",self.env)
        def attempt(name):
            try:
                return service.call(name,"book__stock",{"sku":"A"})["data"]
            except Fault as error:
                return error.error["code"]
        with ThreadPoolExecutor(2) as threads:
            results = list(threads.map(attempt,["manager","helper"]))
        self.assertEqual(results.count("team_budget"),1)
        self.config["teams"]["shop"]["allow"].remove("book__reserve")
        with self.assertRaisesRegex(ValueError,"权限"):
            Relay(self.config,self.root/"bad.sqlite",self.env)
        self.config["routes"]["stock"]["tools"]=["book__stock","book__reserve"]
        with self.assertRaisesRegex(ValueError,"契约"):
            Relay(self.config,self.root/"bad.sqlite",self.env)


if __name__=="__main__":
    unittest.main()
