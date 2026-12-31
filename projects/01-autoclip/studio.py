#!/usr/bin/env python3
"""拾光 · local Tk editor, using the same analysis and rendering core as clip.py."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, replace
import json
import shutil
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from threading import Event, Thread
from time import monotonic
import tkinter as tk
from tkinter import filedialog, messagebox, ttk
from types import SimpleNamespace

from clip import captions, check_plan, copy_for, export, inspect, load_cues, section, source_file
from styles import PROFILES, read_style, validate
from batch import batch
from calendar_view import CalendarView
from highlights import Cue, choose, translate

BG, PANEL, INK, MUTED = "#10161b", "#1b242b", "#edf3f6", "#a6bac5"
MINT, EDGE, BLUE = "#76e5be", "#354954", "#355975"
WIDTH, HEIGHT, FPS = 576, 324, 12


def clock(seconds):
    minutes, tenths = divmod(round(10 * seconds), 600)
    return f"{minutes:02}:{tenths // 10:02}.{tenths % 10}"


def display(seconds):
    return f"{seconds:.3f}".rstrip("0").rstrip(".")


def open_file(path):
    if sys.platform == "win32":
        os.startfile(str(path))
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)])


@dataclass
class Take:
    original: dict
    start: float
    end: float
    keep: bool = True

    def edit(self, start, end, duration):
        if not (0 <= start < end <= duration):
            raise ValueError(f"起点要早于终点，范围为 0 到 {display(duration)} 秒。")
        if end - start < min(.1, duration) - 1e-7:
            raise ValueError("请保留至少 0.1 秒画面。")
        self.start, self.end = start, end

    def clip(self):
        return {**self.original, "start": self.start, "end": self.end}


def analyze(video, info, subtitles, length, count, settings):
    start = float(settings["start"]) if settings["start"] else None
    end = float(settings["end"]) if settings["end"] else None
    window = section(info, start, end)
    options = SimpleNamespace(subs=subtitles, transcribe=None, asr=settings["asr"] or None, window=window)
    with tempfile.TemporaryDirectory() as folder:
        cues = captions(video, info, options, Path(folder))
    if window:
        cues = [c for c in cues if c.start < window[1] and c.end > window[0]]
    model = settings["model"] or None
    if settings["translate"] and not model:
        raise ValueError("要翻译字幕，请填写模型名称。")
    clips = choose(video, info, cues, length, count, settings["keywords"].split(), model,
                   window=window, vision=settings["vision"] or None, query=settings["find"] or None,
                   reference=settings["reference"] or None)
    copy_for(clips, cues)
    if settings["translate"]:
        cues = translate(cues, model, settings["translate"])
    check_plan(clips, info["duration"])
    return [Take(c, c["start"], c["end"]) for c in clips], cues


def render(video, info, takes, cues, portrait, target, layout, style, follow):
    if target.resolve() == video.resolve():
        raise ValueError("请给成片取一个新名字，保留原片。")
    if target.suffix.lower() != ".mp4":
        raise ValueError("请选择 .mp4 文件名。")
    check_plan(takes, info["duration"])
    with tempfile.TemporaryDirectory(dir=target.parent) as folder:
        temp = Path(folder)
        output = temp / "cuts"
        output.mkdir()
        export(video, takes, cues, output, temp, portrait, layout=layout, style=style, track=follow)
        (output / "reel.mp4").replace(target)
    return target


def decode(video, at, until, frames, stop):
    """Read scaled RGB frames in the background. Only the UI thread touches Tk."""
    scale = f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease"
    args = ["ffmpeg", "-nostdin", "-loglevel", "error", "-ss", str(at), "-i", str(video),
            "-map", "0:v:0", "-an", "-vf", f"{scale},pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2,setsar=1",
            "-pix_fmt", "rgb24", "-f", "rawvideo"]
    args += ["-frames:v", "1"] if until is None else ["-t", str(until - at), "-r", str(FPS)]
    number = 0
    try:
        with subprocess.Popen(args + ["-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            while not stop.is_set():
                data = proc.stdout.read(WIDTH * HEIGHT * 3)
                if len(data) != WIDTH * HEIGHT * 3:
                    break
                if not number:
                    first = monotonic()
                if stop.wait(max(0, first + number / FPS - monotonic())):
                    break
                frames.append((at + number / FPS, data))
                number += 1
            if stop.is_set():
                proc.terminate()
            elif proc.wait() or not number:
                raise ValueError("这个时间点没有可预览的画面。")
        frames.append((None, None))
    except (ValueError, OSError) as exc:
        frames.append((None, str(exc)))


class Studio:
    def __init__(self, root):
        self.root = root
        root.title("拾光  ·  本地高光剪辑")
        root.configure(bg=BG)
        root.minsize(950, 672)
        root.geometry("1000x716")
        root.protocol("WM_DELETE_WINDOW", self.close)
        self.worker = ThreadPoolExecutor(max_workers=1)
        self.sample_dir = tempfile.TemporaryDirectory()
        self.video = self.result = self.subtitles = self.last_batch = None
        self.takes, self.cues, self.frames = [], [], deque()
        self.index, self.cursor, self.drag = 0, 0., None
        self.busy = self.playing = self.closing = False
        self.stop_event = Event()
        self.length, self.count = tk.StringVar(value="15"), tk.StringVar(value="3")
        self.start, self.end = tk.StringVar(), tk.StringVar()
        self.keep, self.portrait = tk.BooleanVar(), tk.BooleanVar()
        self.settings = dict(start="", end="", keywords="", find="", reference="", model="", asr="", vision="", translate="",
                             layout="original", style="", follow="")
        self.imported_style = None
        self.listen, self.audio = tk.BooleanVar(), None
        self.status = tk.StringVar(value="选一条本地视频，或先用 12 秒的小火箭试剪。")
        self.build()
        self.update_controls()
        self.poll_id = root.after(20, self.poll)

    def build(self):
        style = ttk.Style()
        style.theme_use("clam")
        font = ("TkDefaultFont", -14)
        style.configure(".", background=BG, foreground=INK, font=font)
        style.configure("TButton", background=EDGE, width=0, borderwidth=0, padding=(12, 8), focusthickness=1)
        style.map("TButton", background=[("disabled", "#223038"), ("pressed", BLUE), ("active", "#42616e")],
                  foreground=[("disabled", "#7a929e")])
        style.configure("Accent.TButton", background=MINT, foreground=BG, font=("TkDefaultFont", -14, "bold"))
        style.map("Accent.TButton", background=[("disabled", EDGE), ("active", "#a5f8df")],
                  foreground=[("disabled", MUTED)])
        style.configure("TCheckbutton", indicatorbackground=EDGE, indicatorforeground=BG)
        style.map("TCheckbutton", background=[("active", BG)], indicatorbackground=[("selected", MINT)])
        style.configure("TSpinbox", fieldbackground=PANEL, bordercolor=EDGE, arrowcolor=INK, padding=5)
        style.map("TSpinbox", fieldbackground=[("disabled", BG)], foreground=[("disabled", MUTED)])

        def row(parent, top=0, **kwargs):
            frame = tk.Frame(parent, bg=BG)
            frame.pack(fill="x", pady=(top, 0), **kwargs)
            return frame

        def label(parent, text, color=INK, size=14, bold=False, **kwargs):
            return tk.Label(parent, text=text, font=("TkDefaultFont", -size, "bold" if bold else "normal"),
                            bg=BG, fg=color, anchor="w", **kwargs)

        def button(parent, text, action, accent=False, side="left"):
            control = ttk.Button(parent, text=text, command=action, style="Accent.TButton" if accent else "TButton")
            control.pack(side=side, padx=(0, 7))
            return control

        def spin(parent, var, high, width, step=1, low=0):
            widget = ttk.Spinbox(parent, textvariable=var, from_=low, to=high, width=width, increment=step, font=font)
            widget.pack(side="left", padx=(5, 12))
            return widget

        outer = tk.Frame(self.root, bg=BG)
        outer.pack(fill="both", expand=True, padx=22, pady=18)
        header = row(outer)
        label(header, "拾光", MINT, 23, True).pack(side="left", padx=(0, 18))
        self.pick_btn = button(header, "选择视频", self.pick)
        self.demo_btn = button(header, "试剪样片", self.demo)
        self.sub_btn = button(header, "添加字幕", self.pick_subtitles)
        self.options_btn = button(header, "剪辑设置", self.options)
        self.link_btn = button(header, "链接录制", self.link)
        self.batch_btn = button(header, "批量", self.batch)
        self.schedule_btn = button(header, "排期", self.schedule)
        self.load_btn = button(header, "读工程", self.read_session)
        self.store_btn = button(header, "存工程", self.save_session)
        self.filename = label(header, "还没有选择视频", MUTED, width=1)
        self.filename.pack(side="left", fill="x", expand=True, padx=(5, 0))

        work = row(outer, 16)
        player = tk.Frame(work, bg=BG, width=WIDTH, height=398)
        player.pack(side="left", anchor="n")
        player.pack_propagate(False)
        self.screen = tk.Canvas(player, width=WIDTH, height=HEIGHT, bg="#080d10", highlightthickness=0)
        self.screen.pack()
        self.screen.create_text(WIDTH / 2, HEIGHT / 2, text="在这里预览原片和候选片段", fill=MUTED,
                                font=("TkDefaultFont", -16))
        bar = row(player, 8)
        self.play_btn = button(bar, "播放原片", self.play)
        self.preview_btn = button(bar, "预览此段", lambda: self.play(True))
        self.original_btn = button(bar, "打开原片", lambda: self.open(self.video))
        self.listen_btn = ttk.Checkbutton(bar, text="声音", variable=self.listen)
        self.listen_btn.pack(side="left")
        self.clock = label(bar, "00:00.0  /  00:00.0", MINT, 13)
        self.clock.pack(side="right")
        self.caption = label(player, "窗口静音预览，打开原片可听声音。", MUTED, 13)
        self.caption.pack(fill="x", pady=(5, 0))

        right = tk.Frame(work, bg=BG, width=310, height=398)
        right.pack(side="left", fill="both", expand=True, padx=(20, 0))
        right.pack_propagate(False)
        settings = row(right)
        label(settings, "每段约").pack(side="left")
        self.seconds = spin(settings, self.length, 600, 4, low=1)
        label(settings, "秒，最多").pack(side="left")
        self.limit = spin(settings, self.count, 100, 3, low=1)
        label(settings, "段").pack(side="left")
        controls = row(right, 10)
        self.analyze_btn = button(controls, "分析高光", self.find, True)
        self.summary = label(controls, "等待分析", MUTED, 13)
        self.summary.pack(side="left", padx=(4, 0))
        self.progress = ttk.Progressbar(right, mode="indeterminate", length=80)
        block = tk.Frame(right, bg=PANEL)
        block.pack(fill="both", expand=True, pady=(12, 5))
        scroll = ttk.Scrollbar(block)
        scroll.pack(side="right", fill="y")
        self.list = tk.Listbox(block, bg=PANEL, fg=INK, selectbackground=BLUE, selectforeground=INK,
                               bd=0, activestyle="none", highlightthickness=1, highlightcolor=MINT,
                               highlightbackground=EDGE, font=("TkDefaultFont", -15), height=4,
                               exportselection=False, yscrollcommand=scroll.set)
        self.list.pack(side="left", fill="both", expand=True)
        scroll.configure(command=self.list.yview)
        self.list.bind("<<ListboxSelect>>", self.select)
        self.list.bind("<space>", self.toggle)
        self.list.bind("<Double-Button-1>", self.toggle)
        self.detail = label(right, "选中一段后，可拖动时间轴两端。", MUTED, 13)
        self.detail.pack(fill="x", pady=(4, 6))
        edit = row(right, 2)
        label(edit, "起点").pack(side="left")
        self.start_input = spin(edit, self.start, 0, 7, .1)
        label(edit, "终点").pack(side="left")
        self.end_input = spin(edit, self.end, 0, 7, .1)
        for widget in (self.start_input, self.end_input):
            widget.bind("<Return>", self.apply)
            widget.configure(command=self.apply)
        edit_buttons = row(right, 10)
        self.apply_btn = button(edit_buttons, "更新时间", self.apply)
        self.reset_btn = button(edit_buttons, "还原", self.reset)
        self.keep_btn = ttk.Checkbutton(edit_buttons, text="保留此段", variable=self.keep, command=self.set_keep)
        self.keep_btn.pack(side="left", padx=(3, 0))

        heading = row(outer, 12)
        label(heading, "原片时间轴", INK, 15, True).pack(side="left")
        label(heading, "点按定位，拖动两端裁切。", MUTED, 13).pack(side="left", padx=12)
        self.insert_btn = button(heading, "新增", self.insert)
        self.split_btn = button(heading, "切开", self.split)
        self.up_btn = button(heading, "上移", lambda: self.reorder(-1))
        self.down_btn = button(heading, "下移", lambda: self.reorder(1))
        self.edit_btn = button(heading, "字幕与标题", self.edit_text)
        self.delete_btn = button(heading, "删段", self.remove)
        self.track = tk.Canvas(outer, bg=PANEL, height=80, highlightthickness=0)
        self.track.pack(fill="x", pady=(7, 0))
        self.track.bind("<Configure>", lambda _: self.draw())
        self.track.bind("<Button-1>", self.press)
        self.track.bind("<B1-Motion>", self.move)
        self.track.bind("<ButtonRelease-1>", self.release)
        footer = row(outer, 12)
        self.export_btn = button(footer, "导出 MP4", self.save, True, "right")
        self.open_btn = button(footer, "打开成片", lambda: self.open(self.result), side="right")
        self.portrait_btn = ttk.Checkbutton(footer, text="竖屏 9∶16", variable=self.portrait)
        self.portrait_btn.pack(side="right", padx=(0, 12))
        label(footer, "", MUTED, 13, textvariable=self.status).pack(side="left", fill="x", expand=True)

    @property
    def duration(self):
        return self.info["duration"] if self.video else 0.

    @property
    def current(self):
        return self.takes[self.index]

    def update_controls(self):
        has_source, selected = bool(self.video), bool(self.takes)
        groups = [
            (True, [self.pick_btn, self.demo_btn, self.seconds, self.limit,
                    self.options_btn, self.link_btn, self.batch_btn, self.schedule_btn]),
            (has_source, [self.load_btn, self.insert_btn]),
            (has_source and self.info["audio"] and shutil.which("ffplay"), [self.listen_btn]),
            (selected, [self.store_btn, self.split_btn, self.edit_btn, self.delete_btn]),
            (selected and self.index > 0, [self.up_btn]),
            (selected and self.index < len(self.takes)-1, [self.down_btn]),
            (has_source, [self.sub_btn, self.play_btn, self.original_btn, self.analyze_btn]),
            (selected, [self.preview_btn, self.start_input, self.end_input, self.keep_btn,
                        self.apply_btn, self.reset_btn, self.portrait_btn]),
            (any(t.keep for t in self.takes), [self.export_btn]),
            (self.result, [self.open_btn]),
        ]
        for enabled, widgets in groups:
            for widget in widgets:
                widget.state(["!disabled" if enabled and not self.busy else "disabled"])
        self.list.configure(state="disabled" if self.busy else "normal")
        self.play_btn.configure(text="停止预览" if self.playing else "播放原片")

    def job(self, text, work, done):
        self.stop()
        self.busy = True
        self.update_controls()
        self.status.set(text)
        self.progress.place(relx=1, y=49, anchor="e")
        self.summary.configure(text="")
        self.progress.start()
        future = self.worker.submit(work)

        def check():
            if not future.done():
                self.root.after(40, check)
                return
            self.progress.stop()
            self.progress.place_forget()
            self.busy = False
            self.update_controls()
            self.refresh()
            if self.closing:
                self.close()
                return
            try:
                done(future.result())
            except (ValueError, OSError, ImportError, RuntimeError, subprocess.SubprocessError) as exc:
                self.status.set("操作未完成，请检查输入。")
                messagebox.showerror("拾光", str(exc), parent=self.root)
            self.update_controls()

        self.root.after(40, check)

    def pick(self):
        path = filedialog.askopenfilename(parent=self.root, title="选择原片",
                                          filetypes=[("视频", "*.mp4 *.mov *.mkv *.webm *.avi *.m4v"), ("所有文件", "*")])
        if path:
            video = Path(path)
            self.job("正在读取原片…", lambda: inspect(video), lambda info: self.load(video, info))

    def demo(self):
        from examples.flight import generate

        video = Path(self.sample_dir.name) / "小火箭.mp4"

        def prepare():
            if not video.exists():
                generate(video)
            return inspect(video)

        def ready(info):
            self.load(video, info)
            self.subtitles = Path(__file__).resolve().parent / "examples" / "flight.srt"
            self.sub_btn.configure(text="更换字幕")
            self.length.set("3")
            self.count.set("2")
            self.status.set("已载入样片和字幕。点「分析高光」试试。")

        self.job("正在绘制小火箭样片…", prepare, ready)

    def load(self, video, info):
        self.video, self.info = video, info
        self.settings.update(start="", end="")
        self.imported_style = None
        self.takes, self.cues, self.result, self.subtitles = [], [], None, None
        self.sub_btn.configure(text="添加字幕")
        self.screen.delete("all")
        self.filename.configure(text=f"{video.name}  ·  {clock(self.duration)}")
        self.length.set(str(min(15, max(1, int(self.duration / 3)))))
        self.start_input.configure(to=self.duration)
        self.end_input.configure(to=self.duration)
        self.refresh()
        self.seek(0)
        self.status.set("设置每段时长和段数，点击「分析高光」。")

    def pick_subtitles(self):
        path = filedialog.askopenfilename(parent=self.root, title="选择 UTF-8 字幕", filetypes=[("字幕", "*.srt *.vtt")])
        if path:
            self.subtitles = Path(path)
            self.stop()
            self.sub_btn.configure(text="更换字幕")
            self.takes, self.cues = [], []
            self.refresh()
            self.position()
            self.status.set(f"字幕已选 {self.subtitles.name}，请重新分析。")

    def dialog(self, title, fields, submit, note=""):
        window = tk.Toplevel(self.root)
        window.title(title)
        window.configure(bg=BG, padx=18, pady=15)
        window.transient(self.root)
        window.grab_set()
        values = {}
        for i, (key, label, initial, *choices) in enumerate(fields):
            tk.Label(window, text=label, bg=BG, fg=INK).grid(row=i, column=0, padx=8, pady=4, sticky="w")
            value = values[key] = tk.StringVar(value=initial)
            if choices:
                widget = ttk.Combobox(window, width=36, values=choices[0], textvariable=value, state="readonly")
            else:
                widget = tk.Entry(window, width=38, bg=PANEL, fg=INK, insertbackground=INK, textvariable=value)
            widget.grid(row=i, column=1, pady=4, sticky="ew")
            if key == "reference":
                def choose_reference():
                    path = filedialog.askopenfilename(parent=window, title="选择画面参考图",
                                                      filetypes=[("图片", "*.jpg *.jpeg *.png *.webp")])
                    if path:
                        values["reference"].set(path)
                        values["find"].set("")
                ttk.Button(window, text="选图", command=choose_reference).grid(row=i, column=2, padx=5)
        if note:
            tk.Label(window, text=note, bg=BG, fg=MUTED, wraplength=440, justify="left").grid(
                row=len(fields), columnspan=2, pady=10)

        def apply():
            try:
                submit({key: value.get().strip() for key, value in values.items()})
            except (ValueError, OSError, KeyError, TypeError) as exc:
                messagebox.showerror("拾光", str(exc), parent=window)
                return
            window.destroy()

        ttk.Button(window, text="取消", command=window.destroy).grid(row=len(fields)+1, column=0, pady=8)
        ttk.Button(window, text="确定", command=apply, style="Accent.TButton").grid(
            row=len(fields)+1, column=1, pady=8, sticky="e")
        window.bind("<Escape>", lambda _: window.destroy())

    def options(self):
        labels = {
            "start": "分析起点（秒）", "end": "分析终点（秒）", "keywords": "关键词（空格分隔）",
            "find": "本机找画面", "reference": "或用参考图片",
            "model": "字幕模型", "vision": "看图模型", "asr": "语音识别模型", "translate": "译文语言",
            "layout": "画幅", "follow": "构图跟踪", "style": "烧录样式",
        }
        choices = {"layout": ["original", "portrait", "square", "split"],
                   "follow": ["", "motion", "face"], "style": ["", *PROFILES]}
        fields = [(key, label, self.settings[key], *([choices[key]] if key in choices else []))
                  for key, label in labels.items()]

        if self.portrait.get():
            fields = [(k, label, "portrait" if k=="layout" else v, *choices) for k,label,v,*choices in fields]

        def submit(data):
            if data["find"] and data["reference"]:
                raise ValueError("本地检索请在画面描述与参考图片中选择一种。")
            if self.video:
                section(self.info, float(data["start"]) if data["start"] else None,
                        float(data["end"]) if data["end"] else None)
            self.portrait.set(data["layout"] == "portrait")
            if data["layout"] == "portrait":
                data["layout"] = "original"
            self.settings = data
            self.imported_style = None
            self.status.set("设置已更新。更改了分析参数时，请重新分析。")

        self.dialog("剪辑设置", fields, submit, "本机找画面需提前准备 CLIP，建议使用英文短语。填写字幕或看图模型后，分析时会把字幕或抽样画面发往已配置的模型地址。"
                    "外部字幕优先于语音识别。画幅可选原画、竖屏、方形、上下分屏。跟踪可选运动或最大人脸。")

    def link(self):
        def submit(data):
            url = data["url"]
            if not url.startswith(("https://", "http://", "rtmp://", "rtmps://", "srt://")):
                raise ValueError("请输入视频或直播流地址。")
            limit = int(data["duration"]) if data["duration"] else None
            folder = filedialog.askdirectory(parent=self.root, title="选择下载文件夹")
            if not folder:
                return

            def download():
                with tempfile.TemporaryDirectory(dir=folder) as work:
                    origin = source_file(url, Path(work), limit)
                    dest = Path(folder) / origin.name
                    if dest.exists():
                        raise ValueError(f"{dest.name} 已经存在，请换一个文件夹。")
                    info = inspect(origin)
                    origin.rename(dest)
                    return dest, info
            self.job("正在读取链接…", download, lambda result: self.load(*result))

        self.dialog("链接和直播", [("url", "视频或直播地址", ""), ("duration", "录制秒数", "")], submit,
                    "点播视频留空录制秒数。直播请填写 1–86400 秒，完成后原始录像留在所选文件夹。")

    def batch(self):
        folder = filedialog.askdirectory(parent=self.root, title="选择录制完成的录像文件夹")
        if not folder:
            return
        source = Path(folder)
        destination = source / "拾光批量输出"

        def ready(rows):
            self.last_batch = destination
            done = sum(r["status"] == "ready" for r in rows)
            self.status.set(f"已完成 {done} / {len(rows)} 个任务。详见「拾光批量输出」中的 queue.json。")

        self.job("正在逐个处理录像…", lambda: batch(source, destination), ready)

    def schedule(self):
        options = {"parent": self.root, "title": "选择批量输出或命令行成片目录"}
        if self.last_batch:
            options["initialdir"] = str(self.last_batch)
        selected = filedialog.askdirectory(**options)
        if not selected:
            return
        try:
            self.stop()
            self.calendar = CalendarView(self.root, Path(selected), self.open)
        except (OSError, ValueError, KeyError, IndexError, TypeError) as exc:
            messagebox.showerror("读取排期失败", str(exc), parent=self.root)

    def insert(self):
        if len(self.takes) >= 100:
            self.status.set("一个工程最多保留 100 段。")
            return
        a = min(self.cursor, max(0, self.duration-.1))
        try:
            length = int(self.length.get())
            if not 1 <= length <= 600:
                raise ValueError
        except ValueError:
            self.status.set("每段时长须为 1–600 秒。")
            return
        b = min(a + length, self.duration)
        item = Take({"start": a, "end": b}, a, b)
        self.index = self.index+1 if self.takes else 0
        self.takes.insert(self.index, item)
        self.refresh()

    def split(self):
        item = self.current
        if len(self.takes) >= 100 or not item.start+.1 <= self.cursor <= item.end-.1:
            self.status.set("请在所选片段内部点一个切分位置，左右至少各留 0.1 秒。")
            return
        self.stop()
        left, right = item.clip(), item.clip()
        left["end"] = right["start"] = self.cursor
        for data in (left, right):
            data.pop("track", None)
        self.takes[self.index:self.index+1] = [
            Take(left, item.start, self.cursor, item.keep), Take(right, self.cursor, item.end, item.keep)]
        self.refresh()
        self.status.set("已按播放头位置切成两段。")

    def reorder(self, delta):
        to = self.index+delta
        self.takes[to], self.takes[self.index] = self.current, self.takes[to]
        self.index = to
        self.refresh()

    def remove(self):
        self.stop()
        self.takes.pop(self.index)
        self.index = max(0, min(self.index, len(self.takes)-1))
        self.refresh()

    def edit_text(self):
        take = self.current
        index = next((i for i, cue in enumerate(self.cues) if cue.start <= self.cursor < cue.end), None)
        cue = self.cues[index] if index is not None else Cue(take.start, take.end, "")
        self.stop()

        def submit(values):
            focus = float(values["focus"])
            if not 0 <= focus <= 1:
                raise ValueError("水平焦点为 0 到 1，0.5 居中。")
            if focus != take.original.get("focus", .5):
                take.original.pop("track", None)
            take.original["title"] = values["title"]
            take.original["focus"] = focus
            line = values["text"].replace("\\n", "\n")
            if index is not None:
                if line:
                    self.cues[index] = replace(cue, text=line)
                else:
                    self.cues.pop(index)
            elif line:
                self.cues.append(replace(cue, text=line))
                self.cues.sort(key=lambda c: c.start)
            self.refresh()
            self.position()

        self.dialog("字幕与标题", [
            ("title", "封面标题", take.original.get("title", "")),
            ("focus", "水平焦点（0–1）", str(take.original.get("focus", .5))),
            ("text", "播放头处字幕", cue.text.replace("\n", "\\n")),
        ], submit, "清空文字会删除当前字幕。播放头没有字幕时，新增内容覆盖本段时长。输入 \\n 可换行。")

    def save_session(self):
        if not self.apply(preview=False):
            return
        path = filedialog.asksaveasfilename(parent=self.root, title="保存工程", defaultextension=".json",
                                            filetypes=[("JSON 工程", "*.json")])
        if not path:
            return
        data = {
            "duration": self.duration, "layout": "portrait" if self.portrait.get() else self.settings["layout"],
            "style": self.imported_style or read_style(self.settings["style"]),
            "captions": [asdict(c) for c in self.cues],
            "clips": [{**t.clip(), "keep": t.keep} for t in self.takes],
        }
        file = Path(path)
        if file.suffix.lower() != ".json" or file.resolve() == self.video.resolve():
            self.status.set("请把工程保存为新的 JSON 文件。")
            return
        file.write_text(json.dumps(data, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        self.status.set(f"工程已保存至 {file.name}")

    def read_session(self):
        path = filedialog.askopenfilename(parent=self.root, title="读取工程", filetypes=[("JSON 工程", "*.json")])
        if not path:
            return
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8"))
            check_plan(data["clips"], self.duration)
            cues = load_cues(data.get("captions", []))
            items = [Take(c, c["start"], c["end"], c.get("keep", True)) for c in data["clips"]]
            style = validate(data["style"]) if data.get("style") else None
            layout = data.get("layout", "original")
            if layout not in ("original", "square", "portrait", "split"):
                raise ValueError("无效画幅。")
        except (OSError, KeyError, ValueError, AttributeError, TypeError) as exc:
            messagebox.showerror("读取失败", str(exc), parent=self.root)
            return
        self.takes, self.cues, self.index = items, cues, 0
        self.imported_style = style
        self.settings.update(layout="original" if layout == "portrait" else layout, style="", follow="")
        self.portrait.set(layout == "portrait")
        self.refresh()
        self.seek((self.current.start + self.current.end)/2)
        self.status.set(f"已载入 {len(items)} 段，修改后可再次保存工程。")

    def find(self):
        try:
            length, count = int(self.length.get()), int(self.count.get())
            if not 1 <= length <= 600 or not 1 <= count <= 100:
                raise ValueError
        except ValueError:
            self.status.set("每段请填 1–600 秒，段数填 1–100 的整数。")
            return

        def ready(result):
            self.takes, self.cues = result
            self.index = 0
            self.refresh()
            self.seek((self.current.start + self.current.end) / 2)
            self.status.set("选择片段预览，空格切换保留。导出时按列表顺序合并。")

        self.job("正在分析画面、声音和字幕…",
                 lambda: analyze(self.video, self.info, self.subtitles, length, count, self.settings.copy()), ready)

    def refresh(self):
        self.list.delete(0, "end")
        for i, take in enumerate(self.takes):
            mark = "保留" if take.keep else "跳过"
            self.list.insert("end", f"  {i + 1:02}   {mark}    {clock(take.start)}   —   {clock(take.end)}")
        if self.takes:
            self.list.selection_set(self.index)
            self.list.activate(self.index)
            self.list.see(self.index)
            self.keep.set(self.current.keep)
            self.start.set(display(self.current.start))
            self.end.set(display(self.current.end))
            excerpt = " ".join(c.text for c in self.cues if c.start < self.current.end and c.end > self.current.start)
            similarity = self.current.original.get("signals", {}).get("clip_similarity")
            note = f"本地视觉相似度 {similarity:.3f}" if similarity is not None else (
                f"第 {self.index + 1} 段，时长 {self.current.end - self.current.start:.2f} 秒")
            self.detail.configure(text=note if similarity is not None else excerpt[:23] or note)
            kept = [t.end - t.start for t in self.takes if t.keep]
            self.summary.configure(text=f"保留 {len(kept)} / {len(self.takes)} 段   ·   {sum(kept):.1f} 秒")
        else:
            self.start.set("")
            self.end.set("")
            self.keep.set(False)
            self.detail.configure(text="选中一段后，可拖动时间轴两端。")
            self.summary.configure(text="等待分析")
        self.update_controls()
        self.draw()

    def select(self, event=None):
        picked = self.list.curselection()
        if not picked or self.busy or picked[0] == self.index:
            return
        self.index = picked[0]
        self.refresh()
        self.seek((self.current.start + self.current.end) / 2)

    def toggle(self, event):
        if self.takes and not self.busy:
            self.keep.set(not self.current.keep)
            self.set_keep()
        return "break"

    def set_keep(self):
        self.current.keep = self.keep.get()
        self.refresh()
        if not any(t.keep for t in self.takes):
            self.status.set("请至少保留一个片段再导出。")
        else:
            self.status.set("已更新保留列表。")

    def apply(self, event=None, *, preview=True):
        try:
            start, end = float(self.start.get()), float(self.end.get())
            if self.end.get() == display(self.duration):
                end = self.duration
            self.current.edit(start, end, self.duration)
        except ValueError:
            self.status.set(f"起点要早于终点，范围 0–{display(self.duration)} 秒，最短 0.1 秒。")
            return False
        self.refresh()
        if preview:
            self.seek(start)
            self.status.set("已更新时间。")
        return True

    def reset(self):
        take = self.current
        take.start, take.end = take.original["start"], take.original["end"]
        self.refresh()
        self.seek((take.start + take.end) / 2)
        self.status.set("已还原这段的推荐时间。")

    def x(self, seconds):
        return 22 + seconds / self.duration * max(1, self.track.winfo_width() - 44)

    def time_at(self, x):
        return max(0, min(self.duration, (x - 22) / max(1, self.track.winfo_width() - 44) * self.duration))

    def draw(self):
        axis = self.track
        axis.delete("all")
        if not self.video:
            axis.create_text(22, 40, text="分析完成后，这里会显示每个片段在原片中的位置。", anchor="w", fill=MUTED)
            return
        axis.create_rectangle(22, 12, self.x(self.duration), 46, fill=EDGE, outline="")
        for i in range(7):
            t = self.duration * i / 6
            x = self.x(t)
            axis.create_line(x, 47, x, 51, fill=MUTED)
            axis.create_text(x, 63, text=clock(t), fill=MUTED, anchor="w" if i == 0 else "e" if i == 6 else "center",
                             font=("TkDefaultFont", -12))
        for i in sorted(range(len(self.takes)), key=lambda j: j == self.index):
            t = self.takes[i]
            left, right = self.x(t.start), self.x(t.end)
            selected = i == self.index
            fill = (MINT if selected else BLUE) if t.keep else "#30363c"
            axis.create_rectangle(left, 12, right, 46, fill=fill, outline=MINT if selected else PANEL, width=2)
            if right - left > 45:
                axis.create_text((left + right) / 2, 29, text=f"{i + 1:02}" if t.keep else "跳过",
                                 fill=BG if selected and t.keep else INK)
            if selected:
                for x in (left, right):
                    axis.create_rectangle(x - 5, 9, x + 5, 49, fill=MINT, outline=BG)
                    axis.create_line(x, 20, x, 38, fill=BG, width=2)
        x = self.x(self.cursor)
        axis.create_line(x, 4, x, 53, fill="#ffb671", width=2)
        axis.create_polygon(x - 5, 3, x + 5, 3, x, 10, fill="#ffb671")

    def press(self, event):
        if self.busy or not self.video:
            return
        self.stop()
        point = self.time_at(event.x)
        if self.takes and 7 <= event.y <= 51:
            a, b = self.x(self.current.start), self.x(self.current.end)
            if min(abs(event.x - a), abs(event.x - b)) <= 9:
                self.drag = "start" if abs(event.x - a) < abs(event.x - b) else "end"
                return
            for i, take in enumerate(self.takes):
                if take.start <= point <= take.end:
                    self.index = i
                    self.refresh()
                    break
        self.seek(point)

    def move(self, event):
        if not self.drag:
            return
        take = self.current
        point = round(self.time_at(event.x), 2)
        if self.drag == "start":
            take.start = max(0, min(point, take.end - .1))
            self.cursor = take.start
        else:
            take.end = min(self.duration, max(point, take.start + .1))
            self.cursor = take.end
        self.refresh()
        self.position()

    def release(self, event):
        if self.drag:
            self.drag = None
            self.seek(self.cursor)
            self.status.set("已更新剪辑范围，点「预览此段」查看。")

    def stop(self):
        self.stop_event.set()
        if self.audio is not None:
            if self.audio.poll() is None:
                self.audio.terminate()
            self.audio = None
        self.frames = deque()
        self.drag = None
        self.playing = False
        self.update_controls()

    def seek(self, at, until=None):
        self.stop()
        self.cursor = min(at, self.duration)
        self.position()
        self.stop_event, self.frames = Event(), deque(maxlen=2)
        self.playing = until is not None
        self.update_controls()
        at = min(at, max(0, self.duration - .08))
        if until is not None and self.listen.get() and self.info["audio"] and shutil.which("ffplay"):
            self.audio = subprocess.Popen(["ffplay", "-loglevel", "error", "-nodisp", "-autoexit", "-ss",
                                           str(at), "-t", str(until-at), str(self.video)],
                                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
        Thread(target=decode, args=(self.video, at, until, self.frames, self.stop_event), daemon=True).start()

    def play(self, selection=False):
        if selection:
            if self.apply(preview=False):
                self.seek(self.current.start, self.current.end)
        elif self.playing:
            self.stop()
        else:
            self.seek(self.cursor if self.cursor < self.duration - .1 else 0, self.duration)

    def position(self):
        self.clock.configure(text=f"{clock(self.cursor)}  /  {clock(self.duration)}")
        line = next((c.text for c in self.cues if c.start <= self.cursor < c.end), "")
        self.caption.configure(text=line or "可选中「声音」同步试听带音轨的视频。")
        self.draw()

    def poll(self):
        if self.frames:
            when, data = self.frames.popleft()
            if when is None:
                self.playing = False
                self.update_controls()
                if data:
                    self.status.set(data)
            else:
                self.cursor = when
                self.image = tk.PhotoImage(data=f"P6\n{WIDTH} {HEIGHT}\n255\n".encode() + data, format="PPM")
                self.screen.delete("all")
                self.screen.create_image(0, 0, anchor="nw", image=self.image)
                self.position()
        self.poll_id = self.root.after(20, self.poll)

    def save(self):
        if not self.apply(preview=False):
            return
        path = filedialog.asksaveasfilename(parent=self.root, title="导出高光合辑",
                                            defaultextension=".mp4", filetypes=[("MP4 视频", "*.mp4")],
                                            initialfile=f"{self.video.stem}-高光.mp4")
        if not path:
            return
        clips = [t.clip() for t in self.takes if t.keep]
        portrait = self.portrait.get()
        layout = "portrait" if portrait else self.settings["layout"]
        style = self.imported_style or read_style(self.settings["style"])
        follow = self.settings["follow"] or None

        def ready(result):
            self.result = result
            self.status.set(f"已保存 {result.name}，点「打开成片」播放。")

        self.job("正在导出 MP4…", lambda: render(self.video, self.info, clips, self.cues, portrait, Path(path), layout, style, follow), ready)

    def open(self, path):
        try:
            open_file(path)
        except OSError as exc:
            messagebox.showerror("无法启动播放器", str(exc), parent=self.root)

    def close(self):
        if self.busy:
            self.closing = True
            self.root.withdraw()
            return
        self.stop()
        self.root.after_cancel(self.poll_id)
        self.worker.shutdown(wait=False)
        self.sample_dir.cleanup()
        self.root.destroy()


if __name__ == "__main__":
    window = tk.Tk()
    Studio(window)
    window.mainloop()
