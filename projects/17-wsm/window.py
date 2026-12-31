"""One host window per guest. Arguments are passed directly, never to a shell."""
import shlex
import tkinter as tk
from tkinter import messagebox, ttk

from unicorn import UcError


def show(launch, path, args, stdin):
    root = tk.Tk()
    root.title(f"{path.stem} · ARM64")
    root.minsize(480, 290)
    pane = ttk.Frame(root, padding=18)
    pane.grid(sticky="nsew")
    root.rowconfigure(0, weight=1)
    root.columnconfigure(0, weight=1)
    pane.columnconfigure(1, weight=1)
    pane.rowconfigure(3, weight=1)
    fields = []
    for row, (label, initial) in enumerate((("参数", shlex.join(args)), ("标准输入", stdin))):
        ttk.Label(pane, text=label).grid(row=row, column=0, padx=(0, 10), pady=6, sticky="w")
        field = ttk.Entry(pane)
        field.insert(0, initial)
        field.grid(row=row, column=1, columnspan=2, sticky="ew")
        fields.append(field)
    status = tk.StringVar()
    ttk.Label(pane, textvariable=status).grid(row=2, column=0, columnspan=2, sticky="w", pady=10)
    output = tk.Text(pane, width=64, height=12, wrap="word", padx=12, pady=12,
                     background="#16242a", foreground="#e9fbf1", borderwidth=0)
    output.grid(row=3, column=0, columnspan=3, sticky="nsew")

    def alert(title, message):
        messagebox.showinfo(title=title, message=message, parent=root)
        return 0

    def run(event=None):
        try:
            process = launch(path, shlex.split(fields[0].get()), fields[1].get().encode(), alert)
            if process.resume_at is not None:
                from cocoa_window import CocoaWindow
                pane.destroy()
                CocoaWindow(root, process)
                return
            status.set(f"程序已退出  ·  {process.status}")
            message = (process.stdout + process.stderr).decode("utf-8", "replace")
        except (ValueError, UcError, OSError) as exc:
            status.set("运行失败")
            message = str(exc)
        output.configure(state="normal")
        output.delete("1.0", "end")
        output.insert("1.0", message)
        output.configure(state="disabled")

    ttk.Button(pane, text="运行  ↵", command=run).grid(row=2, column=2, sticky="e")
    for field in fields:
        field.bind("<Return>", run)
    fields[0].focus_set()
    root.after_idle(run)
    root.mainloop()
    return 0
