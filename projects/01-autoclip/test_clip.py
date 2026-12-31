from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

from clip import check_plan, ffmpeg, inspect
from examples.flight import generate
from highlights import Cue, read_cues, schedule, score_with_model, splice_cues, timestamp


class Highlights(unittest.TestCase):
    def test_timeline_preserves_sentences(self):
        cues = read_cues("WEBVTT\n\n01:00.125 --> 01:01.500 align:start\n<b>A &amp; B</b>\n")
        self.assertEqual(cues, [Cue(60.125, 61.5, "A & B")])
        self.assertEqual(timestamp(59.9997), "00:01:00,000")
        joined = splice_cues(cues, [{"start": 60, "end": 61}, {"start": 61.25, "end": 62}])
        self.assertEqual(read_cues(joined), [Cue(.125, 1, "A & B"), Cue(1, 1.25, "A & B")])

    def test_joint_maximum(self):
        options = [dict(start=1, end=4, score=8), dict(start=0, end=3, score=5), dict(start=3, end=6, score=5)]
        self.assertEqual(schedule(options, 1), options[:1])
        self.assertEqual(schedule(options, 2), options[1:])
        with self.assertRaises(ValueError):
            check_plan([{"start": 1, "end": 7}], 6)
        with self.assertRaises(ValueError):
            check_plan([{"start": 1, "end": float("nan")}], 6)

    def test_model_contract(self):
        payload = []

        class TestHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                payload.append(json.loads(req["messages"][1]["content"]))
                ranks = [.3] * len(payload[-1]) if len(payload) < 3 else [4]
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"choices": [{"message": {"content": json.dumps({"scores": ranks})}}]}).encode())

            def log_message(self, *args):
                pass

        with HTTPServer(("127.0.0.1", 0), TestHandler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                with patch.dict(os.environ, {"HIGHLIGHT_API": f"http://127.0.0.1:{server.server_port}", "HIGHLIGHT_TOKEN": ""}):
                    cue = Cue(0, 1, "转折")
                    self.assertEqual(score_with_model([cue] * 33, "test"), [.3] * 33)
                    self.assertEqual(payload, [["转折"] * 32, ["转折"]])
                    with self.assertRaises(ValueError):
                        score_with_model([cue], "test")
            finally:
                server.shutdown()
                thread.join()

    def test_edit_and_render(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            movie = root / "发射 demo.mp4"
            generate(movie)
            output = root / "output"
            args = [sys.executable, "clip.py", movie, "--subs", "examples/flight.srt", "--length", "3", "--count", "2"]
            subprocess.run([*args, "-o", output], check=True, capture_output=True)
            clips = json.loads((output / "timeline.json").read_text())["clips"]
            self.assertEqual(len(clips), 2)
            for clip, keyword in zip(clips, ["发射成功", "第一颗流星"]):
                self.assertIn(keyword, clip["excerpt"])
            self.assertGreater((output / "clip-01.jpg").stat().st_size, 1000)
            reel = inspect(output / "reel.mp4")
            self.assertAlmostEqual(reel["duration"], 6., delta=.08)
            self.assertFalse(reel["audio"])
            self.assertIsNotNone(reel["captions"])
            self.assertEqual(len(read_cues((output / "reel.srt").read_text())), 2)
            repeat = subprocess.run([*args, "-o", output], capture_output=True)
            self.assertNotEqual(repeat.returncode, 0)
            with_audio = root / "noisy.mp4"
            ffmpeg("-f", "lavfi", "-i", "color=c=yellow:s=320x180:r=25:d=12", "-f", "lavfi", "-i", "anoisesrc=d=12:r=8000:seed=12",
                   "-af", "volume='between(t,5,7)':eval=frame", "-c:v", "libx264", "-c:a", "aac", with_audio)
            analysis = root / "analysis"
            subprocess.run([sys.executable, "clip.py", with_audio, "--count", "1", "--length", "2", "--analyze",
                            "-o", analysis], check=True, capture_output=True)
            plan = json.loads((analysis / "timeline.json").read_text())
            self.assertGreater(plan["clips"][0]["signals"]["audio"], .7)
            self.assertFalse((analysis / "reel.mp4").exists())
            edit = root / "edit.json"
            edit.write_text('{"clips":[{"start":4,"end":5.5,"focus":0.4},{"start":0,"end":1}]}')
            revised = root / "revised"
            subprocess.run([sys.executable, "clip.py", with_audio, "--portrait", "--plan", edit,
                            "-o", revised], check=True, capture_output=True)
            result = inspect(revised / "reel.mp4")
            self.assertAlmostEqual(result["duration"], 2.5, delta=.08)
            self.assertTrue(result["audio"])
            size = subprocess.check_output([
                "ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height",
                "-of", "csv=p=0", revised / "reel.mp4",
            ], text=True)
            self.assertEqual(size.strip(), "720,1280")


if __name__ == "__main__":
    unittest.main()
