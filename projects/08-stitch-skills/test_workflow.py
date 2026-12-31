"""Offline contracts for upload, design variants and theme changes."""

import base64
import io
import json
from pathlib import Path
import tempfile
import unittest

from test_stitch import load

asset = load("roundtrip", "asset")
variant = load("variants", "request")
design = load("design", "design")
system = load("system", "system")
theme = load("theme", "theme")


class ContractChecks(unittest.TestCase):
    def test_real_image_and_html_upload_plan_with_fixed_host(self):
        image = Path("examples/demo/mobile.png")
        body = asset.plan("published-test-id", [image, Path("examples/second.html")])
        first, second = body["requests"]
        picture = first["screen"]["screenshot"]
        self.assertEqual(base64.b64decode(picture["fileContentBase64"]), image.read_bytes())
        self.assertEqual(picture["mimeType"], "image/png")
        self.assertEqual(second["screen"]["htmlCode"]["mimeType"], "text/html")

        class Offline:
            def open(self, request, timeout):
                self.request = request
                return io.BytesIO(b'{"count":2}')

        local = Offline()
        answer = asset.send(body, "fixture-only", local)
        self.assertEqual(answer, {"count": 2})
        self.assertEqual(
            local.request.full_url,
            "https://stitch.googleapis.com/v1/projects/published-test-id/screens:batchCreate",
        )
        self.assertEqual(json.loads(local.request.data), body)
        self.assertNotIn("fixture-only", local.request.data.decode())
        self.assertEqual(
            {k.lower(): v for k, v in local.request.header_items()}["x-goog-api-key"], "fixture-only"
        )
        for data in [dict(body, parent="projects/../other"), dict(body, parent="projects/demo123")]:
            with self.assertRaises(ValueError):
                asset.send(data, "fixture-only", local)
        with self.assertRaises(ValueError):
            asset.mime(b"invalid", ".png")

    def test_edit_and_variant_payloads_match_selected_api(self):
        data = json.loads(Path("examples/variant.json").read_text())
        v2 = variant.request(data)
        self.assertEqual(v2["arguments"]["canvasNodeIds"], [data["screen"]])
        self.assertIn("提前两分钟", v2["arguments"]["text"])
        v1 = variant.request(dict(data, api="v1"))
        self.assertEqual(v1["name"], "generate_variants")
        self.assertEqual(v1["arguments"]["variantOptions"]["variantCount"], 2)
        edit = variant.request(dict(data, api="v1", mode="edit"))
        self.assertEqual(edit["name"], "edit_screens")
        self.assertNotIn("variantOptions", edit["arguments"])
        with self.assertRaises(ValueError):
            variant.request(dict(data, count=7))

    def test_theme_patch_is_reviewable_and_creation_is_explicit(self):
        site = json.loads(Path("examples/site.json").read_text())
        site["pages"][0]["canvasNodeId"] = "first-screen"
        tokens, notes = design.design(system.scan(Path("examples")), site)
        self.assertGreaterEqual(tokens["contrast"]["正文"], 4.5)
        self.assertGreaterEqual(tokens["contrast"]["主操作"], 4.5)
        self.assertNotIn("--route", tokens["variables"])
        self.assertIn("--route", notes)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "tokens.json").write_text(json.dumps(tokens))
            (root / "DESIGN.md").write_text(notes)
            original = Path("examples/first.html").read_bytes()
            theme.apply(site, root, Path("examples"), root / "reviewed")
            self.assertEqual(original, Path("examples/first.html").read_bytes())
            copy = (root / "reviewed/first.html").read_text()
            self.assertIn("data-stitch-theme", copy)
            self.assertIn("var(--primary-foreground)", copy)
            calls = json.loads((root / "reviewed/theme-plan.json").read_text())
            self.assertEqual(calls[1]["arguments"]["canvasNodeIds"], ["first-screen"])
            self.assertNotIn("canvas_add", [op["name"] for op in calls])
            self.assertEqual(theme.theme_plan(site, notes, True)[1]["name"], "canvas_add")
            with self.assertRaises(ValueError):
                theme.style({"--background": "url(https://example.com/)"})
