"""Small local Objective-C runtime. Methods execute in the guest ARM64 CPU.

An AppKit view is a record. A host renderer can represent those records with
native controls, without importing any Cocoa binaries on Windows.
"""
from dataclasses import dataclass, field
import math
import struct

from unicorn.arm64_const import UC_ARM64_REG_D0
from macho import Unsupported

IMPORTS = {
    "_objc_autoreleasePoolPush", "_objc_autoreleasePoolPop",
    "_objc_allocateClassPair", "_objc_registerClassPair", "_class_addMethod",
    "_objc_alloc", "_objc_alloc_init", "_objc_opt_class", "_objc_msgSend",
    "_sel_registerName", "_objc_getClass", "_objc_retain", "_objc_release",
}

CLASSES = {"NSObject", "NSApplication", "NSWindow", "NSView", "NSString",
           "NSButton", "NSTextField", "NSFont"}
CLASS_PREFIX = "_OBJC_CLASS_$_"


@dataclass
class Object:
    kind: str
    role: str = ""
    text: str = ""
    tag: int = 0
    rect: tuple = (0, 0, 0, 0)
    children: list = field(default_factory=list)
    target: int = 0
    action: int = 0
    checked: bool = False
    shortcut: str = ""
    placeholder: str = ""
    bold: bool = False
    size: int = 14
    utf8: int = 0


class AppKit:
    def __init__(self, process):
        self.process = process
        self.objects = {}
        self.classes = {}
        self.methods = {}
        self.strings = {}
        self.window = None
        self.application = None
        self.focus = 0

    def new(self, kind, role="", **data):
        address = self.process.allocate(16)
        self.objects[address] = Object(kind, role, **data)
        return address

    def lookup(self, pointer):
        if pointer not in self.objects:
            raise Unsupported("无效的 Objective-C 对象")
        return self.objects[pointer]

    def class_ref(self, name, dynamic=False):
        if name not in self.classes:
            if not dynamic and name not in CLASSES:
                raise Unsupported(f"未实现的 Objective-C 类 {name}")
            self.classes[name] = self.new(name, "class")
        return self.classes[name]

    def string(self, text):
        if text not in self.strings:
            raw = text.encode("utf-8")+b"\0"
            addr = self.process.allocate(len(raw))
            self.process.cpu.mem_write(addr, raw)
            self.strings[text] = self.new("NSString", text=text, utf8=addr)
        return self.strings[text]

    def double(self, index):
        # ARM64 passes NSRect as a homogeneous aggregate in d0 through d3.
        bits = self.process.cpu.reg_read(UC_ARM64_REG_D0+index)
        value, = struct.unpack("<d", struct.pack("<Q", bits))
        if not math.isfinite(value) or abs(value)>32768:
            raise Unsupported("视图坐标超出支持范围")
        return value

    def rect(self):
        return tuple(round(self.double(i)) for i in range(4))

    def selector(self, addr):
        return self.process.cstring(addr).decode("utf-8")

    def method(self, target, selector):
        key = self.lookup(target).kind, self.selector(selector)
        if key not in self.methods:
            raise Unsupported(f"找不到 {key[0]} 的方法 {key[1]}")
        return self.methods[key]

    @property
    def controls(self):
        if not self.window:
            return {}
        view = self.lookup(self.window).children[0]
        return {addr: self.lookup(addr) for addr in self.lookup(view).children}

    def fire(self, sender):
        button = self.lookup(sender)
        if button.action and button.target:
            func = self.method(button.target,button.action)
            self.process.callback(func, button.target, button.action, sender)

    def call(self, name, args):
        a,b,c,d = args[:4]
        if name == "_objc_autoreleasePoolPush":
            return self.process.allocate(8)
        if name in ("_objc_autoreleasePoolPop", "_objc_registerClassPair", "_objc_release"):
            return 0
        if name == "_objc_allocateClassPair":
            return self.class_ref(self.selector(b), dynamic=True)
        if name == "_class_addMethod":
            key = self.lookup(a).kind, self.selector(b)
            if key in self.methods:
                return 0
            self.methods[key] = c
            return 1
        if name == "_objc_getClass":
            return self.class_ref(self.selector(a))
        if name in ("_objc_opt_class", "_sel_registerName", "_objc_retain"):
            return a
        if name in ("_objc_alloc", "_objc_alloc_init"):
            return self.new(self.lookup(a).kind)
        if name == "_objc_msgSend":
            return self.send(a, self.selector(b), args[2:])
        raise Unsupported(f"不支持的 Objective-C 调用 {name}")

    def send(self, receiver, sel, args):
        if not receiver:
            return 0
        obj = self.lookup(receiver)
        a,b,c = args[:3]
        if sel == "class":
            return self.class_ref(obj.kind)
        if sel in ("alloc", "new"):
            return self.new(obj.kind)
        if sel in ("init", "autorelease", "retain"):
            return receiver
        if sel in ("release", "center", "activate", "makeKeyAndOrderFront:"):
            return 0
        if obj.kind == "NSString":
            if sel == "stringWithUTF8String:":
                try:
                    return self.string(self.process.cstring(a).decode("utf-8"))
                except UnicodeDecodeError:
                    return 0
            if sel == "UTF8String":
                return obj.utf8
        if obj.kind == "NSApplication":
            if sel == "sharedApplication":
                if self.application is None:
                    self.application = self.new("NSApplication")
                return self.application
            if sel == "setActivationPolicy:":
                return 1
            if sel == "setDelegate:":
                obj.target = a
                return 0
            if sel == "run":
                self.process.wait_for_events()
                return 0
        if obj.kind == "NSWindow":
            if sel == "initWithContentRect:styleMask:backing:defer:":
                if self.window:
                    raise Unsupported("当前支持单主窗口")
                obj.rect = self.rect()
                self.window = receiver
                obj.children.append(self.new("NSView", "content", rect=obj.rect))
                return receiver
            if sel == "contentView":
                return obj.children[0]
            if sel == "makeFirstResponder:":
                self.focus = a
                return 1
        if obj.kind == "NSView" and sel == "addSubview:":
            self.lookup(a)
            obj.children.append(a)
            return 0
        if obj.kind == "NSFont" and sel in ("systemFontOfSize:", "boldSystemFontOfSize:"):
            return self.new("NSFont", size=round(self.double(0)), bold=sel.startswith("bold"))
        if obj.kind == "NSTextField":
            if sel == "labelWithString:":
                return self.new(obj.kind, "label", text=self.lookup(a).text)
            if sel == "initWithFrame:":
                obj.rect = self.rect()
                obj.role = "entry"
                return receiver
        if obj.kind == "NSButton":
            if sel in ("buttonWithTitle:target:action:", "checkboxWithTitle:target:action:"):
                role = "checkbox" if sel.startswith("checkbox") else "button"
                return self.new(obj.kind, role, text=self.lookup(a).text,target=b,action=c)
            if sel == "state":
                return int(obj.checked)
            if sel == "setState:":
                obj.checked = bool(a)
                return 0
            if sel == "setKeyEquivalent:":
                obj.shortcut = self.lookup(a).text
                return 0
        if sel == "stringValue":
            return self.string(obj.text)
        if sel == "setStringValue:" or sel == "setTitle:":
            obj.text = self.lookup(a).text
        elif sel == "setPlaceholderString:":
            obj.placeholder = self.lookup(a).text
        elif sel == "setTag:":
            obj.tag = a
        elif sel == "setFrame:":
            obj.rect = self.rect()
        elif sel == "setFont:":
            font = self.lookup(a)
            obj.size, obj.bold = font.size, font.bold
        elif sel == "setTarget:":
            obj.target = a
        elif sel == "setAction:":
            obj.action = a
        elif sel == "target":
            return obj.target
        elif sel == "action":
            return obj.action
        elif sel in ("performClick:", "sendAction:to:"):
            target, action = (obj.target,obj.action) if sel == "performClick:" else (b,a)
            self.process.redirect(self.method(target,action), target,action,receiver)
            return None
        else:
            raise Unsupported(f"当前未实现 {obj.kind} 的 {sel} 消息")
        return 0
