"""Two interchangeable sources: a local practice canvas and the primary display."""

from io import BytesIO

from PIL import Image, ImageDraw, ImageFont

KEYS = {
    "ArrowUp": "up",
    "ArrowDown": "down",
    "ArrowLeft": "left",
    "ArrowRight": "right",
    "Backspace": "backspace",
    "Enter": "enter",
    "Delete": "delete",
    "Home": "home",
    "End": "end",
    "PageUp": "page_up",
    "PageDown": "page_down",
    "Shift": "shift",
    "Control": "ctrl",
    "Alt": "alt",
    "Meta": "cmd",
    " ": "space",
}
BUTTONS = {0: "left", 1: "middle", 2: "right"}


def encode(image):
    image.thumbnail((1600, 1000), Image.Resampling.BILINEAR)
    output = BytesIO()
    image.save(output, format="JPEG", quality=78)
    return output.getvalue()


class Practice:
    """A visible, interactive desktop for tests that never requests OS permissions."""

    width, height = 1024, 640

    def __init__(self):
        self.xy = 512, 314
        self.typed = ""
        self.clicks = 0
        self.scroll = 0
        self.pressed = set()

    def frame(self):
        image = Image.new("RGB", (self.width, self.height), "#b7ccc1")
        d = ImageDraw.Draw(image)
        ink = "#142f2f"
        for x in range(0, 1024, 32):
            for y in range(0, 640, 32):
                d.point((x, y), "#527874")
        d.rounded_rectangle((106, 85, 918, 555), radius=20, fill="#faf9f3", outline=ink, width=2)
        d.line((106, 146, 918, 146), fill=ink, width=2)
        for i, color in enumerate(("#dd5e39", "#e5b948", "#427b66")):
            d.ellipse((133 + i * 24, 108, 147 + i * 24, 122), fill=color)

        def text(x, y, label, size, fill=ink):
            d.text((x, y), label, fill, font=ImageFont.load_default(size))

        text(230, 103, "Practice desktop", 21)
        text(153, 195, "Hello, remote.", 54)
        text(155, 282, "Click here or type something", 25)
        d.rounded_rectangle((153, 339, 865, 413), radius=8, fill="#e0ece5")
        text(176, 356, self.typed[-32:] or "_", 29)
        text(
            155,
            461,
            f"Clicks  {self.clicks}       Scroll  {self.scroll}       ({self.xy[0]}, {self.xy[1]})",
            21,
        )
        x, y = self.xy
        d.polygon(
            [(x, y), (x + 7, y + 29), (x + 14, y + 19), (x + 26, y + 19)],
            fill="#ed6c43",
            outline=ink,
            width=2,
        )
        return encode(image)

    def move(self, x, y):
        self.xy = x, y

    def action(self, kind, value, down):
        if down:
            self.pressed.add((kind, value))
            if kind == "button":
                self.clicks += 1
            elif value == "Backspace":
                self.typed = self.typed[:-1]
            elif len(value) == 1:
                self.typed = (self.typed + value)[-48:]
        else:
            self.pressed.discard((kind, value))

    def wheel(self, delta):
        self.scroll += delta

    def close(self):
        pass


class Desktop:
    def __init__(self, control):
        import mss

        self.capture = mss.mss()
        self.screen = self.capture.monitors[1]
        self.width, self.height = self.screen["width"], self.screen["height"]
        if control:
            from pynput import keyboard, mouse

            self.kbd, self.mouse = keyboard.Controller(), mouse.Controller()
            self.buttons = {i: getattr(mouse.Button, key) for i, key in BUTTONS.items()}
            self.keys = {k: getattr(keyboard.Key, value) for k, value in KEYS.items()}

    def frame(self):
        screen = self.capture.grab(self.screen)
        return encode(Image.frombytes("RGB", screen.size, screen.rgb))

    def move(self, x, y):
        self.mouse.position = (self.screen["left"] + x, self.screen["top"] + y)

    def wheel(self, delta):
        self.mouse.scroll(0, delta)

    def action(self, kind, value, down):
        device, code = (
            (self.mouse, self.buttons[value])
            if kind == "button"
            else (self.kbd, self.keys.get(value, value))
        )
        if down:
            device.press(code)
        else:
            device.release(code)

    def close(self):
        self.capture.close()


class Controls:
    def __init__(self, desktop):
        self.desk = desktop
        self.held = set()

    def reset(self):
        for kind, key in tuple(self.held):
            self.desk.action(kind, key, False)
            self.held.remove((kind, key))

    def event(self, msg):
        kind = msg.get("kind")
        if kind == "reset":
            self.reset()
        elif kind == "move":
            x, y = msg.get("x"), msg.get("y")
            if all(type(v) in (int, float) and 0 <= v <= 1 for v in (x, y)):
                self.desk.move(round(x * (self.desk.width - 1)), round(y * (self.desk.height - 1)))
        elif kind == "wheel":
            delta = msg.get("delta")
            if type(delta) is int and 0 < abs(delta) <= 5:
                self.desk.wheel(delta)
        elif kind in ("key", "button"):
            v, down = msg.get("value"), msg.get("down")
            if type(down) is not bool:
                return
            if kind == "key" and not (
                isinstance(v, str)
                and (v in KEYS or (len(v) == 1 and v.isascii() and v.isprintable()))
            ):
                return
            if kind == "button" and not (type(v) is int and v in BUTTONS):
                return
            pair = (kind, v)
            if down == (pair in self.held):
                return
            self.desk.action(kind, v, down)
            if down:
                self.held.add(pair)
            else:
                self.held.remove(pair)
