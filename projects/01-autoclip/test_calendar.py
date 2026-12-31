import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from batch import batch
from clip import parser, run
from postdesk import by_date, conflicts, dump, edit, import_file, load, media_path, save
from semantic import checkpoint


class CalendarTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.queue = self.root / "calendar"
        self.queue.mkdir()
        self.task = self.queue / "trip"
        self.task.mkdir()
        shutil.copyfile("examples/reel.mp4", self.task / "reel.mp4")
        shutil.copyfile("examples/reel.mp4", self.task / "clip-01.mp4")
        self.info = {"id": "trip", "status": "ready", "post_at": "2027-01-03T20:00:00+08:00"}
        self.file = self.root / "batch.json"
        jobs = [{"source": "unused.mp4", "id": "trip"}]
        self.file.write_text(json.dumps({"jobs": jobs}))
        (self.queue / "queue.json").write_text(
            json.dumps({"results": [self.info], "jobs": jobs, "defaults": {}})
        )
        (self.task / "timeline.json").write_text(json.dumps({"clips": [{"title": "一次发射"}]}))

    def test_csv_json_ics_and_manual_state(self):
        rows = load(self.queue)
        title = "=X,中文标题" + "花" * 45
        rows = edit(
            rows,
            "trip/clip-01",
            {
                "title": title,
                "caption": "第一行\n第二行；",
                "channel": "测试频道",
                "post_at": "2027-01-03T12:00:00+00:00",
                "state": "scheduled",
            },
        )
        rows = edit(rows, "trip/reel", {"channel": "测试频道"})
        self.assertEqual(conflicts(rows), set(rows))
        self.assertEqual(len(by_date(rows, date(2027, 1, 2))), 2)
        self.assertFalse(by_date(rows, date(2027, 1, 5)))
        save(self.queue, rows)
        for extension in (".json", ".csv"):
            dest = self.root / ("test" + extension)
            dump(rows, dest)
            self.assertEqual(import_file(load(self.queue), dest), rows)
        self.assertIn("'=X", dest.read_text(encoding="utf-8-sig"))
        raw = (self.queue / "calendar.ics").read_bytes()
        self.assertTrue(all(len(line) <= 75 for line in raw.split(b"\r\n")))
        self.assertEqual(raw.count(b"BEGIN:VEVENT"), 2)
        self.assertIn(b"DTSTART:20270103T120000Z", raw)
        self.assertEqual(media_path(self.queue, "trip/reel"), self.task / "reel.mp4")
        rows = edit(rows, "trip/reel", {"state": "posted"})
        rows = edit(rows, "trip/clip-01", {"state": "cancelled"})
        save(self.queue, rows)
        self.assertNotIn("BEGIN:VEVENT", (self.queue / "calendar.ics").read_text())
        self.assertEqual(conflicts(rows), set())
        with redirect_stdout(StringIO()):
            batch(self.file, self.queue, resume=True)
        self.assertEqual(load(self.queue), rows)
        self.assertEqual(len(by_date(rows, state="posted")), 1)

    def test_calendar_move_and_cancel(self):
        rows = load(self.queue)
        save(self.queue, rows)
        source = self.queue / "calendar.ics"
        external = self.root / "moved.ics"
        raw = source.read_text().replace(
            "DTSTART:20270103T120000Z", "DTSTART;TZID=Asia/Shanghai:20270103T221500"
        )
        external.write_text(raw)
        shifted = import_file(rows, external)
        self.assertEqual(shifted["trip/reel"]["post_at"], "2027-01-03T22:15:00+08:00")
        external.write_text(raw.replace("END:VEVENT", "STATUS:CANCELLED\nEND:VEVENT"))
        self.assertEqual(import_file(rows, external)["trip/reel"]["state"], "cancelled")
        posted = edit(rows, "trip/reel", {"state": "posted"})
        self.assertEqual(import_file(posted, external)["trip/reel"]["state"], "posted")

    def test_bad_import_does_not_partially_write(self):
        rows = load(self.queue)
        save(self.queue, rows)
        before = (self.queue / "posts.json").read_bytes()
        for bad in [
            [{**rows["trip/reel"], "id": "foo/reel"}],
            [rows["trip/reel"]] * 2,
            [{**rows["trip/reel"], "state": "auto"}],
            [{**rows["trip/reel"], "post_at": "2027-01-02"}],
        ]:
            broken = self.root / "broken.json"
            broken.write_text(json.dumps(bad))
            with self.assertRaises(ValueError):
                import_file(rows, broken)
        self.assertEqual(before, (self.queue / "posts.json").read_bytes())
        with self.assertRaises(ValueError):
            edit(rows, "trip/clip-01", {"state": "scheduled"})

    def test_cli_and_missing_local_checkpoint(self):
        result = subprocess.check_output(
            [sys.executable, "postdesk.py", self.queue, "set", "trip/reel", "--state", "posted"], text=True
        )
        self.assertEqual(json.loads(result)["state"], "posted")
        with patch.dict(os.environ, {"HIGHLIGHT_CLIP": str(self.root / "none.safetensors")}):
            with self.assertRaisesRegex(ValueError, "safetensors"):
                checkpoint()
        args = parser().parse_args(
            [
                "examples/scenes.mp4",
                "--find",
                "a basketball",
                "--length",
                "3",
                "--count",
                "1",
                "--analyze",
                "-o",
                str(self.root / "search"),
            ]
        )
        # Verify the timeline integration in ordinary CI without downloading a model.
        with patch("semantic.match", return_value=([0.03] * 16 + [0.31] * 8, 0.5)):
            first = run(args)["clips"][0]
        self.assertGreaterEqual(first["start"], 8)
        self.assertEqual(first["signals"]["clip_similarity"], 0.31)


if __name__ == "__main__":
    unittest.main()
