"""Native editor for a batch directory. Edits stay local until a user acts elsewhere."""

import tkinter as tk
from datetime import date, datetime, timedelta
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

from postdesk import (
    STATES,
    by_date,
    conflicts,
    dump,
    edit,
    import_file,
    load,
    media_path,
    save,
)

INK, PANEL, BACK, MUTED = "#edf3f6", "#1b242b", "#10161b", "#a6bac5"


class CalendarView:
    def __init__(self, parent, folder, open_file):
        self.root = Path(folder)
        self.rows = load(self.root)
        self.open_file = open_file
        self.week = None
        self.key = None
        self.window = win = tk.Toplevel(parent)
        win.title("拾光 · 本地排期 · " + self.root.name)
        win.geometry("910x630")
        win.minsize(840, 606)
        win.configure(background=BACK, padx=18, pady=16)
        win.transient(parent)
        win.grab_set()
        win.bind("<Escape>", lambda _: win.destroy())
        self.filter = tk.StringVar(value="全部")
        self.state = tk.StringVar()
        self.status = tk.StringVar()
        self.date_label = tk.StringVar()
        self.inputs = {k: tk.StringVar() for k in ("title", "channel", "post_at")}
        style = ttk.Style(win)
        style.configure(
            "Calendar.Treeview",
            background=PANEL,
            foreground=INK,
            fieldbackground=PANEL,
            rowheight=29,
            borderwidth=0,
        )
        style.configure("Calendar.Treeview.Heading", foreground=INK, background="#354954", padding=7)
        style.map("Calendar.Treeview", background=[("selected", "#355975")])

        def row():
            bar = tk.Frame(win, bg=BACK)
            bar.pack(fill="x", pady=(0, 10))
            return bar

        def button(bar, name, command, primary=False):
            control = ttk.Button(
                bar, text=name, command=command, style="Accent.TButton" if primary else "TButton"
            )
            control.pack(side="left", padx=(0, 7))
            return control

        def label(bar, text):
            tk.Label(bar, text=text, bg=BACK, fg=MUTED).pack(side="left", padx=(0, 6))

        def combo(bar, var, options):
            c = ttk.Combobox(bar, textvariable=var, values=options, state="readonly", width=12)
            c.pack(side="left", padx=(0, 8))
            return c

        def entry(bar, key, width):
            field = tk.Entry(
                bar,
                textvariable=self.inputs[key],
                width=width,
                background=PANEL,
                fg=INK,
                insertbackground=INK,
            )
            field.pack(side="left", fill="x", expand=True, padx=(0, 8), ipady=4)
            field.bind("<Return>", lambda _: self.commit())

        bar = row()
        button(bar, "全部时间", lambda: self.navigate(None))
        button(bar, "上周", lambda: self.navigate(-1))
        button(bar, "本周", lambda: self.navigate(0))
        button(bar, "下周", lambda: self.navigate(1))
        combo(bar, self.filter, ["全部", *STATES.values()]).bind(
            "<<ComboboxSelected>>", lambda _: self.refresh()
        )
        tk.Label(bar, bg=BACK, fg=INK, textvariable=self.date_label).pack(side="right")
        grid = tk.Frame(win, bg=PANEL)
        grid.pack(fill="both", expand=True, pady=(0, 12))
        cols = ("post_at", "state", "channel", "title", "id")
        self.table = ttk.Treeview(
            grid, columns=cols, show="headings", height=6, selectmode="browse", style="Calendar.Treeview"
        )
        for col, title, width in zip(
            cols, ["排期时间", "状态", "平台", "标题", "素材"], [204, 98, 100, 238, 143]
        ):
            self.table.heading(col, text=title)
            self.table.column(col, width=width, minwidth=55)
        self.table.tag_configure("conflict", foreground="#ffd180")
        self.table.bind("<<TreeviewSelect>>", self.select)
        self.table.bind("<Double-Button-1>", lambda _: self.preview())
        scroll = ttk.Scrollbar(grid, command=self.table.yview)
        scroll.pack(side="right", fill="y")
        self.table.configure(yscrollcommand=scroll.set)
        self.table.pack(fill="both", expand=True)
        details = row()
        label(details, "标题")
        entry(details, "title", 40)
        label(details, "平台")
        entry(details, "channel", 16)
        timing = row()
        label(timing, "时间")
        entry(timing, "post_at", 28)
        label(timing, "留空时区即使用电脑本地时间")
        combo(timing, self.state, list(STATES.values()))
        label(row(), "文案")
        self.caption = tk.Text(
            win,
            height=3,
            wrap="word",
            bg=PANEL,
            fg=INK,
            insertbackground=INK,
            font=("TkDefaultFont", -14),
            padx=6,
            pady=6,
            bd=0,
        )
        self.caption.pack(fill="x", pady=(0, 12))
        bar = row()
        self.commit_btn = button(bar, "保存排期", self.commit, True)
        self.preview_btn = button(bar, "打开素材", self.preview)
        button(bar, "导入清单", self.ingest)
        for ext in ("csv", "json", "ics"):
            button(bar, "导出 " + ext.upper(), lambda ext=ext: self.export(ext))
        tk.Label(win, fg=MUTED, bg=BACK, textvariable=self.status, anchor="w").pack(fill="x")
        self.refresh()

    def navigate(self, delta):
        if delta is None:
            self.week = None
        else:
            base = date.today() if not delta or self.week is None else self.week
            self.week = base + timedelta(days=7 * delta - base.weekday())
        self.refresh()

    def refresh(self):
        state = next((k for k, v in STATES.items() if self.filter.get() == v), None)
        rows = by_date(self.rows, self.week, state)
        clashes = conflicts(self.rows)
        self.date_label.set(
            f"{self.week} 至 {self.week + timedelta(days=6)}" if self.week else f"共 {len(rows)} 项"
        )
        self.table.delete(*self.table.get_children())
        for row in rows:
            self.table.insert(
                "",
                "end",
                iid=row["id"],
                values=(
                    row["post_at"].replace("T", " ") or "待定",
                    STATES[row["state"]],
                    row["channel"],
                    row["title"],
                    row["id"],
                ),
                tags=("conflict",) if row["id"] in clashes else (),
            )
        for button in (self.commit_btn, self.preview_btn):
            button.state(["!disabled" if rows else "disabled"])
        if rows:
            self.key = self.key if self.table.exists(self.key or "none") else rows[0]["id"]
            self.table.selection_set(self.key)
            self.table.see(self.key)
            self.select()
        else:
            self.key = None
            self.state.set("")
            for value in self.inputs.values():
                value.set("")
            self.caption.delete("1.0", "end")
        self.status.set(
            f"{len(clashes)} 项在同一平台时间重合，已标黄。"
            if clashes
            else "只记录本地安排。已手动发布表示你已在平台自行发布。"
        )

    def select(self, event=None):
        selection = self.table.selection()
        if not selection:
            return
        self.key = selection[0]
        row = self.rows[self.key]
        for key, var in self.inputs.items():
            var.set(row[key])
        self.state.set(STATES[row["state"]])
        self.caption.delete("1.0", "end")
        self.caption.insert("1.0", row["caption"])

    def commit(self):
        if not self.key:
            return
        try:
            patch = {k: v.get().strip() for k, v in self.inputs.items()}
            if patch["post_at"]:
                dt = datetime.fromisoformat(patch["post_at"].replace("Z", "+00:00"))
                patch["post_at"] = (dt if dt.tzinfo else dt.astimezone()).isoformat()
            patch.update(
                caption=self.caption.get("1.0", "end-1c"),
                state=next(k for k, v in STATES.items() if self.state.get() == v),
            )
            rows = edit(self.rows, self.key, patch)
            save(self.root, rows)
            self.rows = rows
            self.refresh()
            self.status.set("已保存。" + self.status.get())
        except (OSError, ValueError) as exc:
            messagebox.showerror("排期未保存", str(exc), parent=self.window)

    def preview(self):
        if not self.key:
            return
        try:
            self.open_file(media_path(self.root, self.key))
        except (OSError, ValueError) as exc:
            messagebox.showerror("找不到素材", str(exc), parent=self.window)

    def ingest(self):
        path = filedialog.askopenfilename(
            parent=self.window, title="导入排期", filetypes=[("排期清单", "*.json *.csv *.ics")]
        )
        if not path:
            return
        try:
            rows = import_file(self.rows, Path(path))
            save(self.root, rows)
            self.rows = rows
            self.refresh()
        except (ValueError, OSError) as exc:
            messagebox.showerror("导入失败", str(exc), parent=self.window)

    def export(self, ext):
        path = filedialog.asksaveasfilename(
            parent=self.window,
            initialfile="schedule." + ext,
            defaultextension="." + ext,
            filetypes=[("排期", "*." + ext)],
        )
        if not path:
            return
        try:
            file = Path(path)
            if file.resolve().parent == self.root.resolve() and file.name in {
                "queue.json",
                "timeline.json",
                "posts.json",
            }:
                raise ValueError("请勿覆盖工程原文件。")
            if ext == "ics" and not (self.root / "posts.json").is_file():
                save(self.root, self.rows)
            dump(self.rows, file)
            self.status.set(f"已导出 {file.name}。")
        except (ValueError, OSError) as exc:
            messagebox.showerror("导出失败", str(exc), parent=self.window)
