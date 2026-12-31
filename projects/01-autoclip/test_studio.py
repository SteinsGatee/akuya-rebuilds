"""Exercise real Tk widgets, FFmpeg and FFprobe. Replace only native system dialogs and player launch."""
from pathlib import Path
import tempfile
import time
import tkinter as tk
import unittest
from unittest.mock import patch

from clip import ffmpeg, inspect
from examples.flight import generate
from highlights import read_cues
from studio import Studio, WIDTH, HEIGHT


class DesktopFlow(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.root = tk.Tk()
        # Keep widgets mapped so Tk delivers actual mouse/selection events.
        self.root.attributes("-alpha", 0)
        self.root.overrideredirect(True)
        self.app = Studio(self.root)
        self.addCleanup(self.app.close)
        self.root.update()
        alerts = patch("studio.messagebox.showerror")
        self.error = alerts.start()
        self.addCleanup(alerts.stop)

    def wait(self, predicate=lambda: True):
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            self.root.update()
            if not self.app.busy and predicate():
                return
            time.sleep(.01)
        self.fail(f"超时 · {self.app.status.get()} · {self.error.call_args}")

    def choose(self, row):
        widget = self.app.list
        widget.selection_clear(0, "end")
        widget.selection_set(row)
        widget.event_generate("<<ListboxSelect>>")
        self.root.update()
        self.assertEqual(self.app.index, row)

    def drag_to(self, source, target):
        axis = self.app.track
        start, end = round(self.app.x(source)), round(self.app.x(target))
        axis.event_generate("<Button-1>", x=start, y=24)
        axis.event_generate("<B1-Motion>", x=end, y=24)
        axis.event_generate("<ButtonRelease-1>", x=end, y=24)
        self.root.update()

    def test_pick_preview_trim_export_and_open(self):
        a = self.app
        video, target = self.folder / "火箭 12s.mp4", self.folder / "我的高光.mp4"
        generate(video)
        self.assertTrue(a.export_btn.instate(["disabled"]))
        with patch("studio.filedialog.askopenfilename", return_value=str(video)):
            a.pick_btn.invoke()
        self.wait(lambda: hasattr(a, "image"))
        self.assertEqual((a.image.width(), a.image.height()), (WIDTH, HEIGHT))
        self.assertEqual(a.video, video)
        with patch("studio.filedialog.askopenfilename", return_value=str(Path("examples/flight.srt").resolve())):
            a.sub_btn.invoke()
        a.length.set("3")
        a.count.set("2")
        a.analyze_btn.invoke()
        self.assertTrue(a.export_btn.instate(["disabled"]))
        self.wait()
        self.assertEqual(a.list.size(), 2)
        self.assertIn("发射成功", a.detail.cget("text"))
        self.choose(1)
        self.assertIn("第一颗流星", a.detail.cget("text"))
        a.keep_btn.invoke()
        self.assertFalse(a.current.keep)
        self.choose(0)
        a.keep_btn.invoke()
        self.assertTrue(a.export_btn.instate(["disabled"]))
        a.keep_btn.invoke()
        self.assertTrue(a.export_btn.instate(["!disabled"]))

        original = a.current.start, a.current.end
        self.drag_to(original[0], original[0] + .3)
        self.drag_to(original[1], original[1] - .4)
        self.assertAlmostEqual(a.current.start, original[0] + .3, delta=.02)
        self.assertAlmostEqual(a.current.end, original[1] - .4, delta=.02)
        a.reset_btn.invoke()
        self.assertEqual((a.current.start, a.current.end), original)

        a.start.set("2.5")
        a.end.set("-1")
        with patch("studio.filedialog.asksaveasfilename") as save_dialog:
            a.export_btn.invoke()
            save_dialog.assert_not_called()
        self.assertEqual((a.current.start, a.current.end), original)
        a.end.set("4.5")
        a.apply_btn.invoke()
        self.assertEqual((a.current.start, a.current.end), (2.5, 4.5))
        a.preview_btn.invoke()
        self.wait(lambda: 2.6 < a.cursor < 4.5)
        self.assertTrue(a.playing)
        a.play_btn.invoke()
        self.assertFalse(a.playing)

        with patch("studio.filedialog.asksaveasfilename", return_value=str(target)):
            a.export_btn.invoke()
        self.wait()
        self.error.assert_not_called()
        self.assertEqual(a.result, target)
        info = inspect(target)
        self.assertAlmostEqual(info["duration"], 2, delta=.08)
        self.assertIsNotNone(info["captions"])
        captions = read_cues(ffmpeg("-i", target, "-map", "0:s:0", "-f", "srt", "-"))
        self.assertEqual(len(captions), 1)
        self.assertIn("发射成功", captions[0].text)
        self.assertAlmostEqual(captions[0].start, 0, delta=.05)
        self.assertAlmostEqual(captions[0].end, 2, delta=.05)
        with patch("studio.open_file") as player:
            a.open_btn.invoke()
            player.assert_called_once_with(target)
            a.original_btn.invoke()
            player.assert_called_with(video)

    def test_sample_and_cancel_preserve_source(self):
        a = self.app
        a.demo_btn.invoke()
        self.wait()
        video = a.video
        self.assertTrue(video.exists())
        self.assertTrue(a.subtitles.exists())
        self.assertEqual((a.length.get(), a.count.get()), ("3", "2"))
        before = video.read_bytes()
        a.analyze_btn.invoke()
        self.wait()
        self.assertEqual(a.list.size(), 2)
        with patch("studio.filedialog.askopenfilename", return_value=""):
            a.pick_btn.invoke()
        self.assertEqual(a.video, video)
        self.assertEqual(a.list.size(), 2)
        with patch("studio.filedialog.asksaveasfilename", return_value=str(video)):
            a.export_btn.invoke()
        self.wait()
        self.error.assert_called_once()
        self.assertIn("保留原片", self.error.call_args.args[1])
        self.assertEqual(video.read_bytes(), before)
        self.assertIsNone(a.result)
        self.assertTrue(a.open_btn.instate(["disabled"]))


if __name__ == "__main__":
    unittest.main()
