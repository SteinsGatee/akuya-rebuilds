"""Portable caption styles, overlay generation and cover layouts for FFmpeg."""

import argparse
import io
import json
import os
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile, ZIP_DEFLATED

PROFILES = {
    "night": {"ink": "#fff6d9", "accent": "#ffbe61", "paper": "#10172a", "size": .062, "position": .81},
    "studio": {"ink": "#ffffff", "accent": "#7ef7d2", "paper": "#0d2424", "size": .072, "position": .72},
    "news": {"ink": "#202640", "accent": "#db432b", "paper": "#fffaf0", "size": .055, "position": .87},
    "plum": {"ink": "#ffe7f7", "accent": "#f49bc5", "paper": "#2f0b30", "size": .066, "position": .20},
    "bold": {"ink": "#ffe044", "accent": "#ffffff", "paper": "#161616", "size": .081, "position": .76},
    "ice": {"ink": "#f6fcff", "accent": "#78dbff", "paper": "#101f40", "size": .058, "position": .68},
}
FONTS = [
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "C:/Windows/Fonts/msyhbd.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def validate(data):
    if not isinstance(data, dict) or set(data) != set(PROFILES["night"]):
        raise ValueError("需要 ink、accent、paper、size 和 position 五个样式值。")
    for key in ("ink", "paper", "accent"):
        if not isinstance(data[key], str) or not re.fullmatch(r"#[a-fA-F0-9]{6}", data[key]):
            raise ValueError("请用 #RRGGBB 颜色。")
    for key, lo, hi in (("size", .03, .12), ("position", .1, .91)):
        if type(data[key]) not in (int, float) or not lo <= data[key] <= hi:
            raise ValueError(f"{key} 须在 {lo}–{hi} 之间。")
    return data


def read_style(name):
    if not name:
        return None
    if name in PROFILES:
        return PROFILES[name].copy()
    path = Path(name)
    if path.suffix.lower() == ".zip":
        with ZipFile(path) as archive:
            if archive.getinfo("style.json").file_size > 4096:
                raise ValueError("样式文件过大。")
            return validate(json.loads(archive.read("style.json")))
    return validate(json.loads(path.read_text(encoding="utf-8")))


def font(size):
    from PIL import ImageFont
    path = os.getenv("HIGHLIGHT_FONT") or next((p for p in FONTS if Path(p).is_file()), None)
    if not path:
        raise ValueError("请通过 HIGHLIGHT_FONT 指定中文字体文件。")
    return ImageFont.truetype(path, size)


def wrap(text, face, width):
    lines = []
    for phrase in text.splitlines():
        line = ""
        for word in re.findall(r"[a-zA-Z0-9'._-]+|.", phrase):
            if line and face.getlength(line + word) > width:
                lines.append(line.rstrip())
                line = ""
            for ch in word:
                if line and face.getlength(line + ch) > width:
                    lines.append(line.rstrip())
                    line = ""
                line += ch
        if line.strip():
            lines.append(line.strip())
    return lines


def card(size, text, style, cover=False):
    from PIL import Image, ImageDraw
    width, height = size
    image = Image.new("RGBA", size)
    if not text:
        return image
    draw = ImageDraw.Draw(image)
    base = min(width, height)
    pts = max(10, round(base * (style["size"] * (1.26 if cover else 1))))
    if cover and len(text) <= 16:
        pts = min(pts, round(width*.82/len(text)))
    while True:
        face = font(pts)
        lines = wrap(text, face, width * .84)
        line_height = round(pts * 1.35)
        if line_height * len(lines) < height * .65 or pts <= 9:
            break
        pts = max(9, pts - 2)
    if line_height * len(lines) > height - 12:
        raise ValueError("单条字幕超过一屏，请先在字幕编辑器里拆分。")
    pad = max(3, round(pts * .36))
    box_h = line_height * len(lines) + 2 * pad
    box_w = min(width * .94, max(face.getlength(line) for line in lines) + 3 * pad)
    cx = width / 2
    y = min(height - box_h - pad, max(pad, height * (.72 if cover else style["position"]) - box_h / 2))
    left, right = cx - box_w / 2, cx + box_w / 2
    draw.rounded_rectangle((left, y, right, y + box_h), radius=pad, fill=style["paper"] + "e8")
    draw.rounded_rectangle((left, y, left + max(3, pad * .43), y + box_h), radius=2, fill=style["accent"])
    for index, line in enumerate(lines):
        draw.text((cx, y + pad + line_height * (index + .48)), line, anchor="mm", fill=style["ink"], font=face)
    return image


def title_image(path, text, style):
    from PIL import Image
    with Image.open(path) as original:
        image = original.convert("RGBA")
    image.alpha_composite(card(image.size, text[:36], style, cover=True))
    image.convert("RGB").save(path, quality=93)


def subtitle_track(folder, dimensions, cues, start, end, style):
    """One PNG per change, not per frame. Preserve gaps and overlapping dialogue."""
    folder.mkdir()
    selected = [c for c in cues if c.end > start and c.start < end]
    points = sorted({start, end, *(max(start, c.start) for c in selected), *(min(end, c.end) for c in selected)})
    lines = ["ffconcat version 1.0"]
    for index, (a, b) in enumerate(zip(points, points[1:])):
        text = "\n".join(c.text for c in selected if c.start < b and c.end > a)
        image = card(dimensions, text, style)
        image.save(folder / f"s{index}.png", compress_level=2)
        lines.extend([f"file s{index}.png", f"duration {b-a:.6f}"])
    lines.append(f"file s{len(points)-2}.png")
    track = folder / "sub.ffconcat"
    track.write_text("\n".join(lines) + "\n", encoding="ascii")
    return track


def derive(reference, at):
    from PIL import Image
    raw = subprocess.check_output(["ffmpeg", "-loglevel", "error", "-ss", str(at), "-i", str(reference),
                                   "-frames:v", "1", "-vf", "scale=420:-2", "-f", "image2pipe", "-c:v", "png", "-"])
    frame = Image.open(io.BytesIO(raw)).convert("RGB")
    colors = frame.quantize(10).convert("RGB").getcolors()
    palette = [rgb for _, rgb in sorted(colors, reverse=True)]
    accent = max(palette, key=lambda rgb: max(rgb) - min(rgb))
    darkest = min(palette, key=sum)
    style = PROFILES["night"].copy()
    style["paper"] = "#%02x%02x%02x" % tuple(round(channel * .55) for channel in darkest)
    style["accent"] = "#%02x%02x%02x" % accent
    return style, frame


def pack(style, destination, reference=None):
    from PIL import Image
    style = validate(style)
    source = reference or Image.new("RGB", (540, 320), "#526482")
    preview = source.convert("RGBA")
    preview.alpha_composite(card(preview.size, "这是你的第一条字幕", style))
    data = io.BytesIO()
    preview.convert("RGB").save(data, "JPEG", quality=90)
    with ZipFile(destination, "x", compression=ZIP_DEFLATED) as archive:
        archive.writestr("style.json", json.dumps(style, indent=2))
        archive.writestr("preview.jpg", data.getvalue())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="从一帧画面提取颜色，或把已有样式打包为 ZIP")
    parser.add_argument("output", type=Path)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--sample", type=Path)
    source.add_argument("--style")
    parser.add_argument("--at", type=float, default=0)
    args = parser.parse_args()
    chosen, image = derive(args.sample, args.at) if args.sample else (read_style(args.style), None)
    pack(chosen, args.output, image)
    print(json.dumps(chosen, indent=2))
