"""Render guest-created AppKit controls using their frames and target/actions."""
import sys
import tkinter as tk
from tkinter import ttk
from tkinter.font import nametofont

from macho import Unsupported


class CocoaWindow:
    def __init__(self, root, process):
        self.root, self.process = root, process
        self.ui = process.appkit
        window = self.ui.lookup(self.ui.window)
        width, height = window.rect[2:]
        if not 0 < width <= 4096 or not 0 < height <= 4096:
            raise Unsupported("窗口尺寸超出支持范围")
        self.scale = max(1.0, root.winfo_fpixels("1i") / 96) if sys.platform == "win32" else 1.0
        root.title(window.text)
        root.geometry(f"{self.px(width)}x{self.px(height)}")
        root.resizable(False, False)
        root.protocol("WM_DELETE_WINDOW", self.close)
        self.widgets = {}
        self.values = {}
        self.tags = {}
        self.placeholder = {}
        family = nametofont("TkDefaultFont").actual("family")
        for ref, obj in self.ui.controls.items():
            x, y, w, h = obj.rect
            font = (family, -self.px(obj.size), "bold" if obj.bold else "normal")
            def activate(event=None, ref=ref):
                self.send(ref)
                return "break"
            if obj.role == "entry":
                self.values[ref] = tk.StringVar(root, obj.text)
                widget = ttk.Entry(root, textvariable=self.values[ref], font=font)
                widget.bind("<Return>", activate)
                widget.bind("<<Submit>>", activate)
                if obj.placeholder:
                    hint = ttk.Label(widget, text=obj.placeholder, foreground="#777777")
                    self.placeholder[ref] = hint
                    hint.bind("<Button-1>", lambda e, w=widget: w.focus_set())
                    widget.bind("<FocusIn>", lambda e,h=hint: h.place_forget())
                    widget.bind("<FocusOut>", lambda e,r=ref: self.hint(r))
            elif obj.role == "label":
                widget = ttk.Label(root, text=obj.text, font=font, anchor="w")
            elif obj.role == "button":
                widget = ttk.Button(root, text=obj.text, command=activate)
                if obj.shortcut and obj.shortcut.isalnum() and len(obj.shortcut)==1:
                    modifier = "Command" if sys.platform=="darwin" else "Control"
                    root.bind(f"<{modifier}-{obj.shortcut}>",activate)
            elif obj.role == "checkbox":
                self.values[ref] = tk.BooleanVar(root,obj.checked)
                widget = ttk.Checkbutton(root, text=obj.text, variable=self.values[ref], command=activate)
            else:
                raise Unsupported(f"未知控件 {obj.kind}")
            widget.place(x=self.px(x),y=self.px(height-y-h),width=self.px(w),height=self.px(h))
            self.widgets[ref] = widget
            self.tags[obj.tag] = widget
        self.refresh()
        if self.ui.focus in self.widgets:
            self.widgets[self.ui.focus].focus_set()

    def px(self,value):
        return round(value*self.scale)

    def hint(self, ref):
        if ref not in self.placeholder:
            return
        if not self.values[ref].get() and self.root.focus_get() is not self.widgets[ref]:
            self.placeholder[ref].place(x=self.px(8), rely=0.5, anchor="w")
        else:
            self.placeholder[ref].place_forget()

    def send(self, sender):
        for ref,value in self.values.items():
            obj = self.ui.lookup(ref)
            if obj.role == "checkbox":
                obj.checked = value.get()
            else:
                obj.text = value.get()
        self.ui.fire(sender)
        self.refresh()

    def refresh(self):
        for ref,widget in self.widgets.items():
            obj=self.ui.lookup(ref)
            if obj.role == "entry":
                if self.values[ref].get() != obj.text:
                    self.values[ref].set(obj.text)
                    widget.icursor("end")
                self.hint(ref)
            elif obj.role == "checkbox":
                self.values[ref].set(obj.checked)
            else:
                widget.configure(text=obj.text)

    def close(self):
        try:
            self.process.close_window()
        finally:
            self.root.destroy()


def show(process):
    root=tk.Tk()
    CocoaWindow(root, process)
    root.mainloop()
    return process.status
