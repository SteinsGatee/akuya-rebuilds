"""Team publication, explicit install, and client-side execution with no server command channel."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from copy import deepcopy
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
import unittest
from urllib.error import HTTPError

from catalog import install
from client import request
from examples.providers import Stockroom
from gateway import server
from local_cli import Runner
from protocols import Fault
from relay import Relay


HERE = Path(__file__).resolve().parent


class TeamTests(unittest.TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory(prefix="relay team ")))
        for name in ["skills", "workstation"]:
            shutil.copytree(HERE / "examples" / name, self.root / name)
        self.registry = self.root / "workstation/registry.toml"
        self.config = tomllib.loads((HERE / "examples/team.toml").read_text())
        self.keys = {key: secrets.token_urlsafe(24) for key in ("DESK_TOKEN", "GUEST_TOKEN", "STOCKROOM_KEY")}
        store = ThreadingHTTPServer(("127.0.0.1", 0), Stockroom)
        store.key = self.keys["STOCKROOM_KEY"]
        self.config["providers"]["stockroom"]["base"] = f"http://127.0.0.1:{self.start(store)}"
        self.relay = Relay(self.config, self.root / "usage.sqlite", self.keys)
        self.port = self.start(server(self.relay, 0))

    def start(self, app):
        self.stack.enter_context(app)
        threading.Thread(target=app.serve_forever, kwargs={"poll_interval": 0.04}, daemon=True).start()
        self.stack.callback(app.shutdown)
        return app.server_port

    def cli(self, *args, guest=False, status=0):
        env = {**self.keys, "LANG": "C.UTF-8"}
        if guest:
            env["DESK_TOKEN"] = env["GUEST_TOKEN"]
        user = subprocess.run(
            [sys.executable, HERE / "client.py", "--port", str(self.port), *args],
            env=env,
            cwd=self.root,
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(user.returncode, status, user.stderr)
        for secret in self.keys.values():
            self.assertNotIn(secret, user.stdout + user.stderr)
        return json.loads(user.stdout) if not status else user.stderr

    def test_publication_to_real_client_installation_and_use(self):
        self.assertEqual([s["name"] for s in self.cli("skills", "装箱")["skills"]], ["pack-order"])
        self.assertEqual([s["name"] for s in self.cli("skills", guest=True)["skills"]], ["stock-lookup"])
        error = self.cli("install", "pack-order", "guest", guest=True, status=2)
        self.assertIn("unknown_skill", error)
        self.assertFalse((self.root / "guest").exists())
        installed = self.cli("install", "pack-order", "pack-order")
        self.assertEqual(len(installed["files"]), 4)
        self.assertEqual(
            (self.root / "pack-order/SKILL.md").read_bytes(),
            (self.root / "skills/pack-order/SKILL.md").read_bytes(),
        )
        self.assertEqual(self.relay.ledger.recent("dispatch"), [])
        stock = self.cli("call", "check_stock", "@pack-order/examples/stock.json")
        self.assertEqual(stock["data"]["count"], 18)
        args_before = self.relay.ledger.recent("dispatch")
        local = self.cli("run", self.registry, "count-boxes", "@pack-order/examples/box.json")
        self.assertEqual(local["data"], {"boxes": 3, "last": 1, "space": 5})
        self.assertEqual(self.relay.ledger.recent("dispatch"), args_before)
        self.assertNotIn("argv", str(self.cli("local", self.registry)))
        self.assertEqual(self.cli("local", self.registry, guest=True), [])
        blocked = self.cli(
            "run", self.registry, "count-boxes", '{"pieces":12,"capacity":1}', guest=True, status=2
        )
        self.assertIn("not_granted", blocked)
        self.assertEqual(self.cli("runs", self.registry, guest=True)[0]["state"], "not_granted")
        self.assertEqual([row["trace"] for row in self.cli("runs", self.registry)], [local["trace"]])

    def test_mcp_exposes_only_reader_resources_and_no_host_execution(self):
        token = self.keys["GUEST_TOKEN"]

        def rpc(method, params):
            return request(
                self.port, token, "/mcp", {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
            )

        items = rpc("resources/list", {})["result"]["resources"]
        self.assertEqual(len(items), 1)
        content = rpc("resources/read", {"uri": items[0]["uri"]})["result"]["contents"][0]
        self.assertIn("name: stock-lookup", content["text"])
        self.assertEqual(
            rpc("resources/read", {"uri": "relay://skills/pack-order/SKILL.md"})["error"]["code"], -32002
        )
        self.assertEqual(rpc("tools/call", {"name": "count-boxes", "arguments": {}})["error"]["code"], -32602)
        with self.assertRaises(HTTPError) as denied:
            request(self.port, self.keys["DESK_TOKEN"], "/v1/run", {"name": "count-boxes"})
        self.assertEqual(denied.exception.code, 404)
        denied.exception.close()

    def test_ungranted_dependencies_and_other_teams_cannot_bypass_membership(self):
        config = deepcopy(self.config)
        config["clients"]["visitor"]["allow"] = []
        changed = Relay(config, self.root / "alternate.sqlite", self.keys)
        self.assertEqual(changed.catalog.list("visitor"), [])
        with self.assertRaises(Fault):
            changed.catalog.get("visitor", "stock-lookup")
        config["teams"]["other"] = {"daily_units": 1, "allow": []}
        config["clients"]["visitor"]["team"] = "other"
        with self.assertRaisesRegex(ValueError, "其他团队"):
            Relay(config, self.root / "another.sqlite", self.keys)
        config = deepcopy(self.config)
        config["clients"]["visitor"]["local_ids"] = ["unknown"]
        with self.assertRaisesRegex(ValueError, "本机工具"):
            Relay(config, self.root / "another.sqlite", self.keys)

    def test_explicit_files_no_credentials_no_symlinks_or_escaped_install(self):
        folder = self.root / "skills/pack-order"
        (folder / "private.txt").write_text(self.keys["DESK_TOKEN"])
        checked = Relay(self.config, self.root / "safe.sqlite", self.keys)
        payload = checked.catalog.get("dispatch", "pack-order")
        self.assertNotIn("private.txt", payload["files"])
        self.assertNotIn(str(self.root), json.dumps(payload))
        for key in ["../escape.json", "examples/../../escape.json", "examples/entry.py", "/tmp/other.json"]:
            bad = deepcopy(payload)
            bad["files"][key] = "{}"
            with self.assertRaises(ValueError):
                install(bad, "pack-order", self.root / "escape")
            self.assertFalse((self.root / "escape").exists())
        (folder / "examples/box.json").unlink()
        (folder / "examples/box.json").symlink_to(folder / "private.txt")
        with self.assertRaisesRegex(ValueError, "符号链接"):
            Relay(self.config, self.root / "bad.sqlite", self.keys)
        (folder / "examples/box.json").unlink()
        (folder / "examples/box.json").write_text(json.dumps({"token": self.keys["STOCKROOM_KEY"]}))
        with self.assertRaises(Fault) as private:
            Relay(self.config, self.root / "bad.sqlite", self.keys)
        self.assertEqual(private.exception.error["code"], "secret_in_response")

    def test_concurrent_install_has_exactly_one_winner_and_never_overwrites(self):
        destination = self.root / "shared"

        def trial(_):
            entry = request(self.port, self.keys["DESK_TOKEN"], "/v1/skills/pack-order")
            try:
                install(entry, "pack-order", destination)
                return True
            except FileExistsError:
                return False

        with ThreadPoolExecutor(6) as pool:
            self.assertEqual(sum(pool.map(trial, range(6))), 1)
        self.assertEqual(json.loads((destination / "examples/box.json").read_text())["capacity"], 6)
        (destination / "SKILL.md").write_text("local edit")
        self.assertFalse(trial(0))
        self.assertEqual((destination / "SKILL.md").read_text(), "local edit")

    def test_real_local_process_failures_and_filtered_environment(self):
        local = self.root / "workstation/boxes.py"
        local.write_text(
            'import json,os\nprint(json.dumps({"inherited":sorted(k for k in os.environ if k.endswith(("KEY","TOKEN")))}))\n'
        )
        args = '{"pieces":1,"capacity":6}'
        self.assertEqual(self.cli("run", self.registry, "count-boxes", args)["data"], {"inherited": []})
        local.write_text('import sys\nprint("internal trace",file=sys.stderr)\nsys.exit(8)\n')
        error = self.cli("run", self.registry, "count-boxes", args, status=2)
        self.assertNotIn("internal trace", error)
        self.assertIn("cli_exit", error)
        local.write_text('print("non-json")\n')
        self.assertIn("cli_json", self.cli("run", self.registry, "count-boxes", args, status=2))
        self.assertIn(
            "invalid_value",
            self.cli("run", self.registry, "count-boxes", '{"pieces":4,"capacity":0}', status=2),
        )
        history = self.cli("runs", self.registry)
        self.assertEqual([row["state"] for row in history], ["invalid_value", "cli_json", "cli_exit", "ok"])
        self.assertEqual(history[2]["exit_code"], 8)
        self.assertNotIn("pieces", str(history))
        self.assertNotIn("inherited", str(history))
        local.unlink()
        local.symlink_to(self.root / "skills/pack-order/SKILL.md")
        with self.assertRaisesRegex(ValueError, "符号链接"):
            Runner(self.registry, self.relay.catalog.grants("dispatch"))

    def test_concurrent_process_audits_are_independent(self):
        credentials = self.relay.catalog.grants("dispatch")

        def invoke(n):
            return Runner(self.registry, credentials).run("count-boxes", {"pieces": n, "capacity": 6})

        with ThreadPoolExecutor(6) as pool:
            result = list(pool.map(invoke, range(12)))
        self.assertEqual([item["data"]["boxes"] for item in result], [(n + 5) // 6 for n in range(12)])
        ids = {r["trace"] for r in result}
        self.assertEqual(len(ids), 12)
        self.assertEqual(ids, {r["trace"] for r in Runner(self.registry, credentials).history()})
        self.assertEqual(self.relay.ledger.recent("dispatch"), [])
        self.assertEqual(self.relay.usage("dispatch")["remaining"], 20)


if __name__ == "__main__":
    unittest.main()
