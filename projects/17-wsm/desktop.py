"""Launch a single authorized Mac application in a dedicated Windows window."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import sys
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from PIL import Image, ImageTk

from bridge import ALIAS, Channel, command, fit, normalized

SCRIPT = Path(__file__).resolve()


def shortcut(path, argv):
    """Create one Windows link at the path explicitly selected by the user."""
    target = Path(sys.executable).with_name("pythonw.exe")
    if not target.exists():
        target = Path(sys.executable)
    env = dict(os.environ, SEAT_DEST=str(Path(path).resolve()), SEAT_APP=str(target),
               SEAT_ARGS=subprocess.list2cmdline([str(SCRIPT), *argv]))
    source = """
$ErrorActionPreference='Stop'
$link=(New-Object -ComObject WScript.Shell).CreateShortcut($env:SEAT_DEST)
$link.TargetPath=$env:SEAT_APP
$link.Arguments=$env:SEAT_ARGS
$link.Save()
"""
    subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", source],
                   check=True, env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def launch_args(options, app):
    if not ALIAS.fullmatch(app):
        raise ValueError("共享清单里的应用编号应只含字母、数字、点、下划线和连字符")
    args = ["--host", options.host] if options.host else []
    if options.sample:
        args.append("--sample")
    return [*args, "--app", app]


class Desktop:
    """One process per application. Decode frames off the Tk event loop."""
    def __init__(self, root, channel, options):
        self.root, self.channel, self.options = root, channel, options
        self.executor = ThreadPoolExecutor(max_workers=1)
        self.status = tk.StringVar(root, "连接中…")
        self.control = tk.BooleanVar(root, False)
        self.events = []
        self.copy_requested = False
        self.frame = None
        self.dragging = False
        self.fullscreen = False
        self.closed = False
        self.root.minsize(420, 290)
        self.root.geometry("820x520")
        self.root.title("Window Seat")
        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.body = ttk.Frame(root)
        self.body.pack(expand=True, fill="both")
        ttk.Label(root, textvariable=self.status, anchor="w", padding=(12, 6)).pack(fill="x")
        if options.app:
            self.call("windows", self.choose_window, id=options.app)
        else:
            self.call("list", self.library)

    def call(self, op, done, **kwargs):
        future = self.executor.submit(self.channel.request, op, **kwargs)

        def poll():
            if self.closed:
                return
            if not future.done():
                self.root.after(8, poll)
                return
            try:
                done(*future.result())
            except (OSError, ValueError, RuntimeError, KeyError) as exc:
                self.status.set("连接已停止")
                messagebox.showerror("Window Seat", str(exc), parent=self.root)
                self.close()
        self.root.after(8, poll)

    def clear(self):
        for component in self.body.winfo_children():
            component.destroy()

    def library(self, info, _frame):
        self.clear()
        pane = ttk.Frame(self.body, padding=22)
        pane.pack(fill="both", expand=True)
        ttk.Label(pane, text="应用库", font=("", 20, "bold")).pack(anchor="w", pady=(0, 15))
        available = info["apps"]
        for item in available:
            args = launch_args(self.options, item["id"])
            row = ttk.Frame(pane, padding=(0, 5))
            row.pack(fill="x")
            ttk.Label(row, text=item["name"]).pack(side="left", expand=True, fill="x")
            ttk.Button(row, text="打开", command=lambda a=args: subprocess.Popen(
                [sys.executable, str(SCRIPT), *a])).pack(side="right")
            if os.name == "nt":
                ttk.Button(row, text="保存快捷方式", command=lambda a=args: self.pin(a)).pack(side="right")
        owner = self.options.host or "本机示例"
        self.status.set(f"{owner}   ·   {len(available)} 个应用")

    def pin(self, args):
        path = filedialog.asksaveasfilename(parent=self.root, title="保存 Windows 快捷方式",
                                             defaultextension=".lnk", filetypes=[("快捷方式", "*.lnk")])
        if path:
            try:
                shortcut(path, args)
                self.status.set("已保存 " + path)
            except (OSError, subprocess.CalledProcessError) as exc:
                messagebox.showerror("无法创建快捷方式", str(exc), parent=self.root)

    def choose_window(self, info, _frame):
        windows = info["windows"]
        if len(windows) < 2:
            self.connect(windows[0]["id"] if windows else None)
            return
        self.status.set("选择一个窗口，连接期间不会切换到其他窗口")
        for item in windows:
            ttk.Button(self.body, text=item["name"] or str(item["id"]),
                       command=lambda i=item["id"]: self.connect(i)).pack(fill="x", padx=18, pady=5)

    def connect(self, identifier):
        self.clear()
        self.status.set("正在打开应用…")
        self.call("open", self.opened, id=self.options.app, window=identifier)

    def opened(self, info, _frame):
        self.root.title(info["name"] + "  ·  Window Seat")
        bar = ttk.Frame(self.body, padding=(8, 6))
        bar.pack(fill="x")
        self.control.set(bool(self.options.sample and info["control"]))
        if info["control"]:
            ttk.Checkbutton(bar, text="允许输入", variable=self.control, command=self.focus).pack(side="left")
            ttk.Button(bar, text="贴入文字", command=self.paste).pack(side="left", padx=5)
            ttk.Button(bar, text="复制选中", command=lambda: self.event(type="copy")).pack(side="left")
        else:
            ttk.Label(bar, text="仅观看").pack(side="left")
        ttk.Button(bar, text="全屏  F11", command=self.toggle_fullscreen).pack(side="right")
        self.canvas = tk.Canvas(self.body, bg="#131a1d", highlightthickness=0)
        self.canvas.pack(fill="both", expand=True)
        self.surface = self.canvas.create_image(0, 0, anchor="nw")
        self.canvas.focus_set()
        self.canvas.bind("<Configure>", lambda _: self.redraw())
        self.canvas.bind("<ButtonPress-1>", lambda e: self.point("down", e))
        self.canvas.bind("<B1-Motion>", lambda e: self.point("drag", e))
        self.canvas.bind("<ButtonRelease-1>", lambda e: self.point("up", e))
        self.canvas.bind("<MouseWheel>", lambda e: self.point("wheel", e))
        self.canvas.bind("<KeyPress>", self.key)
        self.root.bind("<F11>", self.toggle_fullscreen)
        self.root.bind("<Alt-Return>", self.toggle_fullscreen)
        self.pull()

    def focus(self):
        self.canvas.focus_set()
        if self.control.get():
            self.event(type="focus")
        else:
            self.events.clear()
            self.dragging = False

    def toggle_fullscreen(self, _event=None):
        self.fullscreen = not self.fullscreen
        self.root.attributes("-fullscreen", self.fullscreen)
        return "break"

    def event(self, **item):
        if self.control.get():
            if item["type"] == "drag" and self.events and self.events[-1]["type"] == "drag":
                self.events[-1] = item
            elif len(self.events) < 128:
                self.events.append(item)

    def paste(self):
        if not self.control.get():
            return
        try:
            text = self.root.clipboard_get()
        except tk.TclError:
            self.status.set("剪贴板里没有文字")
            return
        if len(text.encode("utf-16-le")) > 4096:
            self.status.set("一次最多贴入 2048 个 UTF-16 单元")
            return
        self.event(type="text", text=text)
        self.canvas.focus_set()

    def key(self, event):
        if (event.keysym == "F11" or (self.fullscreen and event.keysym == "Escape") or
                (event.keysym == "Return" and event.state & (0x20000 | 8))):
            return self.toggle_fullscreen()
        code = event.keysym
        if event.state & 4:
            if code.lower() == "v":
                self.paste()
            elif code.lower() == "c":
                self.event(type="copy")
            elif code.lower() in ("a","s","z","f","n"):
                self.event(type="key", key=code.lower(), command=True, shift=bool(event.state & 1))
        elif code in ("Return","Tab","BackSpace","Escape","Delete","Left","Right","Up","Down",
                      "Home","End","Prior","Next"):
            self.event(type="key", key=code, shift=bool(event.state & 1))
        elif event.char and event.char.isprintable():
            self.event(type="text", text=event.char)
        return "break"

    def point(self, kind, event):
        self.canvas.focus_set()
        if self.frame is None or not self.control.get():
            return
        values = normalized(self.rect, event.x, event.y, clamp=self.dragging)
        if not values or (kind in ("up","drag") and not self.dragging):
            return
        if kind == "wheel":
            values["amount"] = 1 if event.delta > 0 else -1
        elif kind == "down":
            self.dragging = True
        elif kind == "up":
            self.dragging = False
        self.event(type=kind, **values)

    def redraw(self):
        if self.frame is None:
            return
        self.rect = fit(*self.frame.size, self.canvas.winfo_width(), self.canvas.winfo_height())
        x, y, w, h = self.rect
        self.image = ImageTk.PhotoImage(self.frame.resize((w,h), Image.Resampling.BILINEAR))
        self.canvas.coords(self.surface, x, y)
        self.canvas.itemconfigure(self.surface, image=self.image)

    def pull(self):
        if self.closed:
            return
        if self.root.state() == "iconic" and not self.events:
            self.root.after(300, self.pull)
            return
        pending, self.events = self.events, []
        self.copy_requested = any(e["type"] == "copy" for e in pending)
        self.call("frame", self.update, events=pending, width=max(640, self.canvas.winfo_width()))

    def update(self, info, frame):
        if frame is not None:
            self.frame = frame
            self.redraw()
        if "notice" in info:
            self.control.set(False)
            self.status.set(info["notice"])
        elif self.copy_requested and "selection" in info:
            self.root.clipboard_clear()
            self.root.clipboard_append(info["selection"])
            self.status.set("已复制选中文字")
        elif frame is not None:
            self.status.set(f"{self.options.host or '本机示例'}  ·  {info['width']} × {info['height']}")
        self.root.after(40, self.pull)

    def close(self):
        if self.closed:
            return
        self.closed = True
        self.channel.close()
        self.executor.shutdown(wait=False, cancel_futures=True)
        self.root.destroy()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", help="已配置密钥和主机指纹的 SSH 别名")
    parser.add_argument("--app", help="指定应用清单中的 ID，否则打开应用库")
    parser.add_argument("--sample", action="store_true", help="运行独立计数器示例")
    args = parser.parse_args()
    try:
        cmd = command(args.host, args.sample)
        if args.app and not ALIAS.fullmatch(args.app):
            parser.error("应用编号无效")
        root = tk.Tk()
        channel = Channel(cmd)
        Desktop(root, channel, args)
        root.mainloop()
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
