from contextlib import contextmanager, redirect_stdout
from functools import partial
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from batch import batch, discover
from clip import ffmpeg, inspect, parser, run
from examples.flight import generate
from highlights import strength
from reframe import pan
from styles import derive, pack, read_style


@contextmanager
def server(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as host:
        thread = Thread(target=host.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{host.server_port}"
        finally:
            host.shutdown()
            thread.join()


class QuietFileServer(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Workflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.root = Path(folder.name)
        cls.movie = cls.root / "flight.mp4"
        generate(cls.movie)
        cls.subs = cls.root / "flight.srt"
        cls.subs.write_bytes(Path("examples/flight.srt").read_bytes())

    def render(self, key, *options, source=None):
        args = parser().parse_args([str(source or self.movie), "-o", str(self.root / key), *map(str, options)])
        return run(args)

    def test_prefix_maximum(self):
        vals = [.1, 0, .2, 1, .4, 0]
        for width in range(1, len(vals)+1):
            for i, score in enumerate(strength(vals, width)):
                section = vals[i:i+width]
                self.assertAlmostEqual(score, .55*sum(section)/width+.45*max(section))
        with self.assertRaises(ValueError):
            pan({"track": [[0, .4], [-1, .1]]})

    def test_select_style_and_reopen(self):
        style, reference = derive(self.movie, 1.0)
        bundle = self.root / "style.zip"
        pack(style, bundle, reference)
        self.assertEqual(read_style(bundle), style)
        project = self.render("styled", "--subs", self.subs, "--start", "2", "--end", "5",
                              "--layout", "portrait", "--follow", "motion", "--style", bundle)
        item = project["clips"][0]
        self.assertEqual((item["start"], item["end"]), (2., 5.))
        self.assertIn("发射成功", item["title"])
        self.assertGreaterEqual(len(item["track"]), 2)
        self.assertTrue(all(.29 < x < .54 for _, x in item["track"]))
        video = self.root / "styled/reel.mp4"
        self.assertEqual(inspect(video)["dimensions"], [720, 1280])
        self.assertIsNone(inspect(video)["captions"])
        self.assertTrue((video.parent / "clip-01.jpg").is_file())
        self.assertIn("发射", video.with_suffix(".srt").read_text())
        self.assertAlmostEqual(inspect(video)["duration"], 3., delta=.08)
        self.render("split", "--plan", video.parent / "timeline.json", "--layout", "split", "--clean")
        info = inspect(self.root / "split/reel.mp4")
        self.assertIsNotNone(info["captions"])
        self.assertEqual(info["dimensions"], [720, 1280])
        self.assertIn("发射", (self.root / "split/reel.srt").read_text())

    def test_chapter_and_batches(self):
        chapter = self.root / "metadata.txt"
        chapter.write_text(";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=6000\ntitle=Intro\n"
                           "[CHAPTER]\nTIMEBASE=1/1000\nSTART=6000\nEND=12000\ntitle=Comet\n")
        movie = self.root / "chapters.mp4"
        ffmpeg("-i", self.movie, "-f", "ffmetadata", "-i", chapter, "-map_metadata", "1", "-map_chapters", "1",
               "-map", "0", "-c", "copy", movie)
        self.assertEqual(inspect(movie)["chapters"][1]["title"], "Comet")
        self.assertIn({"source": "flight.mp4", "subs": "flight.srt"},
                      [{k: v for k, v in j.items() if k != "id"} for j in discover(self.root)])
        jobs = {"defaults": {"length": 3, "count": 1, "subs": self.subs.name}, "jobs": [
            {"id": "first", "source": movie.name, "chapter": 2, "post_at": "2027-01-02T18:30:00+08:00"},
            {"id": "missing", "source": "missing.mp4"},
            {"id": "last", "source": self.movie.name, "analyze": True},
        ]}
        queue = self.root / "queue.json"
        out = self.root / "batch"
        queue.write_text(json.dumps(jobs))
        with redirect_stdout(io.StringIO()):
            rows = batch(queue, out)
        self.assertEqual([r["status"] for r in rows], ["ready", "failed", "analyzed"])
        self.assertIn("流星", rows[0]["title"])
        self.assertIn("DTSTART:20270102T103000Z", (out / "calendar.ics").read_text())
        changed = (out / "first/reel.mp4").stat().st_mtime_ns
        (self.root / "missing.mp4").write_bytes(self.movie.read_bytes())
        with redirect_stdout(io.StringIO()):
            rows = batch(queue, out, resume=True)
        self.assertEqual(rows[1]["status"], "ready")
        self.assertEqual((out / "first/reel.mp4").stat().st_mtime_ns, changed)

    def test_hls_stream(self):
        ffmpeg("-i", self.movie, "-c:v", "libx264", "-g", "20", "-hls_time", "1",
               "-hls_list_size", "0", "-f", "hls", self.root / "show.m3u8")
        with server(partial(QuietFileServer, directory=str(self.root))) as url:
            self.render("live", "--capture", 3, "--length", 2, "--count", 1, source=url+"/show.m3u8")
        self.assertAlmostEqual(inspect(self.root / "live/capture.mkv")["duration"], 3, delta=.25)
        self.assertAlmostEqual(inspect(self.root / "live/reel.mp4")["duration"], 2, delta=.1)

    def test_transcript_vision_and_translation(self):
        calls = []

        class LocalModel(BaseHTTPRequestHandler):
            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                content = req["messages"][1]["content"]
                role = req["messages"][0]["content"]
                self.send_response(200)
                self.end_headers()
                if isinstance(content, list):
                    calls.append("vision")
                    assert all(img["image_url"]["url"].startswith("data:image/jpeg;base64,") for img in content)
                    result = {"scores": [.7] * len(content)}
                elif "lines" in req["response_format"]["json_schema"]["schema"]["properties"]:
                    calls.append("translation")
                    result = {"lines": ["Launch!"] * len(json.loads(content[content.find("["):]))}
                elif "title" in role:
                    calls.append("copy")
                    result = {"title": "小火箭", "description": "点火升空"}
                else:
                    calls.append("score")
                    result = {"scores": [.9] * len(json.loads(content[content.find("["):]))}
                self.wfile.write(json.dumps({"choices": [{"message": {"content": json.dumps(result)}}]}).encode())

            def log_message(self, *args):
                pass

        with server(LocalModel) as url, patch.dict(os.environ, {"HIGHLIGHT_API": url, "HIGHLIGHT_TOKEN": ""}):
            plan = self.render("ai", "--start", 2, "--end", 5, "--model", "test", "--vision", "local",
                               "--subs", self.subs, "--translate", "英语", "--copy", "--analyze")
        self.assertEqual(set(calls), {"vision", "translation", "copy", "score"})
        self.assertEqual(plan["clips"][0]["title"], "小火箭")
        self.assertIn("vision", plan["clips"][0]["signals"])
        self.assertIn("成功！\nLaunch!", (self.root / "ai/transcript.srt").read_text())

    def test_stdio_toolchain(self):
        calls = [
            ("clip_probe", {"source": self.movie.name}),
            ("clip_analyze", {"source": self.movie.name, "output": "analysis", "subs": self.subs.name,
                              "count": 1, "length": 3}),
            ("clip_render", {"source": self.movie.name, "output": "final", "plan": "analysis/timeline.json",
                             "layout": "square"}),
            ("clip_results", {"output": "final"}),
            ("clip_results", {"output": "../outside"}),
        ]
        data = [json.dumps({"jsonrpc": "2.0", "id": i, "method": "tools/call",
                            "params": {"name": name, "arguments": params}}) for i, (name, params) in enumerate(calls)]
        raw = subprocess.check_output([sys.executable, "mcp.py", self.root], input="\n".join(data)+"\n", text=True)
        results = [json.loads(line)["result"] for line in raw.splitlines()]
        self.assertFalse(any(r.get("isError") for r in results[:4]), results)
        self.assertTrue(results[4]["isError"])
        self.assertIn("reel.mp4", results[3]["content"][0]["text"])
        self.assertEqual(inspect(self.root / "final/reel.mp4")["dimensions"], [720, 720])


if __name__ == "__main__":
    unittest.main()
