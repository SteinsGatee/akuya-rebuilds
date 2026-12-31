"""Local ANSI, Kitty and DEC Sixel presentation. Keys never go to the host."""

import asyncio
import base64
import os
import re
import shutil
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from io import BytesIO
from itertools import groupby

from PIL import Image


def picture(data):
    if isinstance(data, Image.Image):
        return data
    return Image.open(BytesIO(data)).convert("RGB")


def ansi(data, cols):
    image = picture(data)
    height = max(2, round(image.height * cols / image.width / 2) * 2)
    small = image.resize((cols, height), Image.Resampling.BILINEAR)

    def color(p):
        return ";".join(map(str, p))

    return [
        "".join(
            f"\033[38;2;{color(small.getpixel((x, y)))};48;2;{color(small.getpixel((x, y + 1)))}m▀"
            for x in range(cols)
        )
        + "\033[0m"
        for y in range(0, height, 2)
    ]


def kitty(data, image_id=None):
    if isinstance(data, Image.Image):
        buffer = BytesIO()
        data.save(buffer, "PNG")
        data = buffer.getvalue()
    payload = base64.b64encode(data).decode()
    parts = []
    for start in range(0, len(payload), 4096):
        flags = "a=T,f=100," if start == 0 else ""
        if not start and image_id is not None:
            flags += f"i={image_id},q=2,"
        more = int(start + 4096 < len(payload))
        parts.append("\033_G" + flags + f"m={more};" + payload[start : start + 4096] + "\033\\")
    return "".join(parts)


def runs(values):
    output = []
    for bits, same in groupby(values.rstrip(b"\0")):
        n = sum(1 for _ in same)
        char = chr(63 + bits)
        output.append(f"!{n}{char}" if n >= 4 else char * n)
    return "".join(output)


def sixel(data):
    """DEC Sixel RGB palette; each character packs a vertical column of six pixels."""
    image = picture(data).quantize(colors=64, dither=Image.Dither.NONE)
    width, height = image.size
    colors = image.getpalette()
    output = [f'\033P0;1;0q"1;1;{width};{height}']
    for index in sorted(set(image.tobytes())):
        rgb = ";".join(str(round(n * 100 / 255)) for n in colors[3 * index : 3 * index + 3])
        output.append(f"#{index};2;{rgb}")
    pixels = image.tobytes()
    for y in range(0, height, 6):
        masks = {}
        for bit in range(min(6, height - y)):
            start = (bit + y) * width
            for x, c in enumerate(pixels[start : start + width]):
                if c not in masks:
                    masks[c] = bytearray(width)
                masks[c][x] |= 1 << bit
        output.append("$".join(f"#{c}" + runs(mask) for c, mask in masks.items()))
        if y + 6 < height:
            output.append("-")
    return "".join(output) + "\033\\"


@dataclass
class View:
    zoom: float = 1.0
    x: float = 0.5
    y: float = 0.5

    def limit(self):
        edge = 0.5 / self.zoom
        self.x = min(1 - edge, max(edge, self.x))
        self.y = min(1 - edge, max(edge, self.y))

    def magnify(self, delta, fx=0.5, fy=0.5):
        old = self.zoom
        self.zoom = min(8, max(1, old * (1.25**delta)))
        self.x += (fx - 0.5) * (1 / old - 1 / self.zoom)
        self.y += (fy - 0.5) * (1 / old - 1 / self.zoom)
        self.limit()

    def key(self, key):
        if key in ("+", "=", "-"):
            self.magnify(-1 if key == "-" else 1)
        elif key == "f":
            self.zoom, self.x, self.y = 1.0, 0.5, 0.5
        else:
            dx, dy = {"w": (0, -1), "a": (-1, 0), "s": (0, 1), "d": (1, 0)}.get(key, (0, 0))
            self.x += 0.13 * dx / self.zoom
            self.y += 0.13 * dy / self.zoom
            self.limit()

    def crop(self, data):
        src = picture(data)
        w = max(1, round(src.width / self.zoom))
        h = max(1, round(src.height / self.zoom))
        x = min(src.width - w, max(0, round(self.x * src.width - w / 2)))
        y = min(src.height - h, max(0, round(self.y * src.height - h / 2)))
        return src.crop((x, y, x + w, y + h))


def fit_image(image, cols, rows):
    factor = min(cols * 8 / image.width, rows * 16 / image.height)
    return image.resize(
        (max(1, round(image.width * factor)), max(1, round(image.height * factor))),
        Image.Resampling.BILINEAR,
    )


@contextmanager
def keys():
    """Use the foreground terminal only while this viewer is active."""
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        yield lambda: ""
        return
    if os.name == "nt":
        import msvcrt

        def read():
            if not msvcrt.kbhit():
                return ""
            key = msvcrt.getwch()
            return (
                {"H": "w", "P": "s", "K": "a", "M": "d"}.get(msvcrt.getwch(), "")
                if key in ("\0", "\xe0")
                else key
            )

        yield read
        return
    import select
    import termios
    import tty

    fd = sys.stdin.fileno()
    before = termios.tcgetattr(fd)
    try:
        tty.setcbreak(fd)
        print("\033[?1000h\033[?1006h", end="", flush=True)

        def read():
            return (
                os.read(fd, 1024).decode("ascii", errors="ignore")
                if select.select([fd], [], [], 0)[0]
                else ""
            )

        yield read
    finally:
        print("\033[?1006l\033[?1000l", end="", flush=True)
        termios.tcsetattr(fd, termios.TCSADRAIN, before)


def actions(text, viewport, cols, rows):
    for item in re.finditer(r"\x1b\[<(\d+);(\d+);(\d+)[Mm]|\x1b\[([ABCD])|([+=fwasdq\t-])", text):
        if item[1]:
            if item[1] in ("64", "65"):
                x = max(0, min(1, (int(item[2]) - 1) / cols))
                y = max(0, min(1, (int(item[3]) - 2) / rows))
                viewport.magnify(1 if item[1] == "64" else -1, x, y)
        elif item[4]:
            viewport.key({"A": "w", "B": "s", "C": "d", "D": "a"}[item[4]])
        elif item[5] in ("q", "\t"):
            return item[5]
        else:
            viewport.key(item[5])


async def live(desks, mode, columns):
    views = [View() for _ in desks]
    active = 0
    previous = None
    print("\033[?1049h\033[?25l", end="", flush=True)
    try:
        with keys() as read:
            while not all(d.closed for d in desks):
                cols, rows = shutil.get_terminal_size()
                cols = max(1, min(cols - 1, columns))
                rows = max(1, rows - 3)
                view = views[active]
                action = actions(read(), view, cols, rows)
                if action == "q":
                    break
                if action == "\t":
                    active = (active + 1) % len(desks)
                    view = views[active]
                desk = desks[active]
                status = "离线" if desk.closed else "暂停" if desk.info["paused"] else "查看中"
                current = (active, cols, rows, status, view.zoom, view.x, view.y, desk.frame)
                if current != previous:
                    previous = current
                    title = f"{active + 1}/{len(desks)} {status} {view.zoom:.2f}×  +/- 缩放  方向键平移  f 复位  Tab 切换  q 退出"
                    data = ""
                    if desk.frame and not desk.closed and not desk.info["paused"]:
                        image = view.crop(desk.frame)
                        if mode == "wall":
                            count = max(1, min(cols, int(2 * rows * image.width / image.height)))
                            data = "\n".join(ansi(image, count))
                        else:
                            image = fit_image(image, cols, rows)
                            data = kitty(image, os.getpid()) if mode == "kitty" else sixel(image)
                    clear = f"\033_Ga=d,d=I,i={os.getpid()},q=2\033\\" if mode == "kitty" else ""
                    print(clear + "\033[H\033[2J" + title + "\n" + data, end="", flush=True)
                await asyncio.sleep(0.1)
    finally:
        print("\033[0m\033[?25h\033[?1049l", end="", flush=True)
