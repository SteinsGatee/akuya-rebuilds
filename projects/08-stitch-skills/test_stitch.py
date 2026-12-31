import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import threading
import unittest


def load(name, script):
    module = importlib.util.spec_from_file_location(script, f"skills/stitch-{name}/scripts/{script}.py")
    obj = importlib.util.module_from_spec(module)
    module.loader.exec_module(obj)
    return obj


plan = load("brief", "plan")
stitch = load("roundtrip", "stitch")
audit = load("review", "audit")
variants = load("variants", "compare")
site = load("site", "site")
system = load("system","system")


class MockMCP(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        packet = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.packets.append(packet)
        method, params = packet["method"], packet["params"]
        if self.headers["X-Goog-Api-Key"] != "mock-only":
            return self.send_error(401)
        if method == "initialize":
            reply = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}}
        elif self.headers["Mcp-Session-Id"] != "session-1" or self.headers["MCP-Protocol-Version"] != "2025-06-18":
            return self.send_error(400)
        elif method == "notifications/initialized":
            self.send_response(202)
            self.end_headers()
            return
        elif method == "tools/list" and not params:
            reply = {"tools": [{"name":"get_screen"}], "nextCursor": "next"}
        elif method == "tools/list" and params["cursor"] == "next":
            reply = {"tools": [{"name":"generate_screen_from_text", "inputSchema": {
                "type":"object", "required":["projectId", "prompt", "deviceType"]}}]}
        elif method == "tools/call":
            reply = {"content": [{"type": "resource", "resource": {
                "uri":"screen://demo", "mimeType":"text/html", "text":Path("examples/second.html").read_text()
            }}]}
        else:
            return self.send_error(400)
        payload = json.dumps({"jsonrpc": "2.0", "id": packet["id"], "result": reply})
        self.send_response(200)
        if method == "initialize":
            self.send_header("Mcp-Session-Id", "session-1")
        if method == "tools/call":
            self.send_header("Content-Type", "text/event-stream")
            payload = ': ping\n\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n' + "data: " + payload + "\n\n"
        else:
            self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(payload.encode())


class TestWorkshop(unittest.TestCase):
    def setUp(self):
        self.brief = json.loads(Path("examples/brief.json").read_text())
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name) / "export"

    def test_brief_preserves_task_and_versions(self):
        request = plan.make_plan(self.brief)
        self.assertIn(self.brief["task"], request["arguments"]["prompt"])
        self.brief["api"] = "v2"
        request = plan.make_plan(self.brief)
        self.assertEqual(request["name"], "conversation_send_message")
        self.assertIn("MOBILE", request["arguments"]["text"])
        self.brief["sections"] = []
        with self.assertRaises(ValueError):
            plan.make_plan(self.brief)

    def test_real_loopback_http_json_sse_session_validation_and_artifacts(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), MockMCP)
        server.packets = []
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        client = stitch.Client("mock-only", f"http://127.0.0.1:{server.server_port}/mcp")
        client.connect()
        value = client.call(plan.make_plan(self.brief))
        self.assertEqual([p["method"] for p in server.packets],
                         ["initialize", "notifications/initialized", "tools/list", "tools/list", "tools/call"])
        self.assertEqual(stitch.unpack(value, self.out), ["screen-1.html"])
        self.assertEqual((self.out / "screen-1.html").read_text(), Path("examples/second.html").read_text())
        with self.assertRaisesRegex(ValueError, "缺少参数"):
            client.call({"name": "generate_screen_from_text", "arguments": {}})
        with self.assertRaisesRegex(ValueError, "没有该工具"):
            client.call({"name": "other", "arguments": {}})
        self.assertEqual(sum(p["method"] == "tools/call" for p in server.packets), 1)

    def test_sse_missing_response(self):
        with self.assertRaises(ValueError):
            stitch.event_response(io.BytesIO(b'data: {"id":4}\n\n'), 3)

    def test_artifact_names_are_local_and_no_overwrite(self):
        png = b'\x89PNG\r\n\x1a\n'
        content = {"content":[{"type":"image", "mimeType":"image/png", "data":base64.b64encode(png).decode(),
                               "name":"../../outside.png"}]}
        stitch.unpack(content, self.out)
        self.assertEqual((self.out/"screen-1.png").read_bytes(), png)
        with self.assertRaises(FileExistsError):
            stitch.unpack(content, self.out)

    def test_stitch_v1_image_and_v2_file_get_responses(self):
        html = "<main>Arrival</main>"
        png = b"\\x89PNG\\r\\n\\x1a\\n"
        payload = {"files":[{"path":"screens/home/index.html","content":html},
                            {"path":"../theme.css","content":"main{color:#123}"}]}
        response = {"structuredContent":payload, "content":[
            {"type":"text","text":json.dumps(payload)},
            {"type":"text","text":json.dumps({"image":base64.b64encode(png).decode()})},
            {"type":"text","text":json.dumps({"downloadUrl":"https://example.com/private"})}
        ]}
        self.assertEqual(stitch.unpack(response, self.out), ["screen-1.html", "screen-2.css", "screen-3.png"])
        self.assertEqual((self.out / "screen-1.html").read_text(),html)
        self.assertFalse((self.out.parent / "theme.css").exists())
        self.assertEqual((self.out / "screen-3.png").read_bytes(),png)

    def test_review_and_variants(self):
        first, second = (audit.inspect(Path(f"examples/{name}.html").read_text()) for name in ("first", "second"))
        result = variants.compare(first, second)
        self.assertIn("缺少 viewport", first["issues"])
        self.assertEqual(result["issuesAfter"], [])
        self.assertEqual(result["variables"]["--route"], ["#8aa0bb", "#143f68"])
        self.assertEqual(result["actionsRemoved"], [])
        broken = audit.inspect('<h1>Header</h1><button id="a"></button><img id="a">')
        self.assertEqual(variants.compare(first, broken)["actionsRemoved"], ["开启提醒"])
        self.assertEqual(len(broken["issues"]), 4)

    def test_multi_screen_graph_and_theme_conflicts(self):
        manifest = json.loads(Path("examples/site.json").read_text())
        doc, plan = site.contract(manifest)
        self.assertIn("开启提醒 → 核对提醒",doc)
        self.assertEqual(len(plan),2)
        manifest["pages"][1]["canvasNodeId"] = "node-2"
        self.assertEqual(site.contract(manifest)[1][1]["arguments"]["canvasNodeIds"],["node-2"])
        theme = system.scan(Path("examples"))
        self.assertEqual(len(theme["conflicts"]["--route"]),2)
        self.assertNotIn("--route",theme["variables"])
        self.assertIn("first.html",system.render(theme))
        manifest["pages"][0]["links"] = {}
        with self.assertRaisesRegex(ValueError,"入口无法到达"):
            site.contract(manifest)

    def test_upload_plan_reads_only_assets_named_in_graph_and_checkpoints_each_response(self):
        manifest = json.loads(Path("examples/site.json").read_text())
        theme = self.out.parent/"DESIGN.md"
        theme.write_text(system.render(system.scan(Path("examples"))))
        upload = site.upload(manifest,Path("examples"),theme)
        self.assertEqual([step["name"] for step in upload],["file_save","canvas_add"]*3+["canvas_list","file_get"])
        self.assertIn("东门站",upload[2]["arguments"]["files"][0]["content"])
        self.assertEqual(upload[3]["arguments"]["sourceType"],"SCREEN")
        with self.assertRaisesRegex(ValueError,"替换"):
            stitch.batch(None,upload,self.out)
        manifest["project"]="real-looking-test-id"
        upload=site.upload(manifest,Path("examples"),theme)
        class Local:
            def call(self,payload):
                return {"name":payload["name"]}
        results=stitch.batch(Local(),upload,self.out)
        self.assertEqual(len(results),8)
        self.assertEqual(json.loads((self.out/results[-1]).read_text())["name"],"file_get")
        class Stopped:
            def call(self,payload):
                if payload["name"]=="canvas_add":
                    raise ValueError("interrupted")
                return {"saved":True}
        second=self.out.parent/"stopped"
        with self.assertRaisesRegex(ValueError,"interrupted"):
            stitch.batch(Stopped(),upload,second)
        self.assertEqual(len(list(second.iterdir())),1)

    def test_missing_key(self):
        with self.assertRaises(ValueError):
            stitch.Client(None)


if __name__ == "__main__":
    unittest.main()
