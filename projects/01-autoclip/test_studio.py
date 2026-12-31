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



    def test_edit_captions_split_reorder_round_trip(self):
        app = self.app
        app.demo_btn.invoke()
        self.wait()
        app.analyze_btn.invoke()
        self.wait()
        self.assertEqual(len(app.takes), 2)
        app.cursor = 3.5
        app.split_btn.invoke()
        self.assertEqual(len(app.takes), 3)
        self.assertAlmostEqual(app.takes[0].end, app.takes[1].start)
        original = app.takes[0]
        app.down_btn.invoke()
        self.assertIs(app.takes[1], original)
        app.up_btn.invoke()
        self.assertIs(app.takes[0], original)
        app.insert_btn.invoke()
        self.assertEqual(len(app.takes), 4)
        app.delete_btn.invoke()
        self.assertEqual(len(app.takes), 3)
        self.choose(0)
        app.cursor = 3.
        app.edit_btn.invoke()
        self.root.update()
        modal = next(child for child in self.root.winfo_children() if isinstance(child, tk.Toplevel))
        fields = [child for child in modal.winfo_children() if isinstance(child, tk.Entry)]
        fields[0].delete(0, "end")
        fields[0].insert(0, "新标题")
        fields[2].delete(0, "end")
        fields[2].insert(0, "小火箭起飞")
        next(w for w in modal.winfo_children() if w.winfo_class() == "TButton"
             and str(w.cget("text")) == "确定").invoke()
        self.root.update()
        self.assertIn("小火箭起飞", app.detail.cget("text"))
        self.choose(1)
        app.keep_btn.invoke()
        target = self.folder / "edit.json"
        with patch("studio.filedialog.asksaveasfilename", return_value=str(target)):
            app.store_btn.invoke()
        self.assertTrue(target.exists())
        app.delete_btn.invoke()
        with patch("studio.filedialog.askopenfilename", return_value=str(target)):
            app.load_btn.invoke()
        self.assertEqual(len(app.takes), 3)
        self.assertFalse(app.takes[1].keep)
        self.assertEqual(app.takes[0].original["title"], "新标题")
        self.assertIn("小火箭起飞", app.detail.cget("text"))
        self.error.assert_not_called()


    def test_native_calendar(self):
        import shutil
        from postdesk import load
        folder = self.folder / "成片"
        folder.mkdir()
        shutil.copyfile("examples/portrait.json", folder / "timeline.json")
        shutil.copyfile("examples/portrait.mp4", folder / "reel.mp4")
        with patch("studio.filedialog.askdirectory", return_value=str(folder)):
            self.app.schedule_btn.invoke()
        self.root.update()
        editor = self.app.calendar
        self.assertTrue(editor.table.exists("single/reel"))
        editor.table.selection_set("single/reel")
        self.root.update()
        editor.inputs["post_at"].set("2027-01-02T14:30:00+08:00")
        editor.inputs["channel"].set("手机视频")
        editor.inputs["title"].set("飞向月亮")
        editor.state.set("已排期")
        editor.commit_btn.invoke()
        self.root.update()
        self.assertEqual(load(folder)["single/reel"]["title"], "飞向月亮")
        self.assertIn("DTSTART:20270102T063000Z", (folder / "calendar.ics").read_text())
        editor.filter.set("已排期")
        editor.refresh()
        self.assertEqual(len(editor.table.get_children()),1)
        with patch("studio.open_file") as play:
            editor.preview_btn.invoke()
            play.assert_called_once_with(folder / "reel.mp4")
        editor.window.destroy()
        self.error.assert_not_called()


if __name__ == "__main__":
    unittest.main()
