"""Standalone test application for PCs without a Mac. Uses no screen capture."""
from io import BytesIO
import json
import sys

from PIL import Image, ImageDraw, ImageFont


def render(number, note):
    image = Image.new("RGB", (560, 300), "#192428")
    draw = ImageDraw.Draw(image)
    draw.text((280, 88), str(number), fill="white", font=ImageFont.load_default(size=68), anchor="mm")
    draw.text((280, 166), note[-48:], fill="#b7d5ce", font=ImageFont.load_default(size=18), anchor="mm")
    for i, label in enumerate(("-1", "+1")):
        x = 48 + 240*i
        draw.rounded_rectangle((x, 222, x+224, 274), 10, fill="#305853")
        draw.text((x+112, 248), label, fill="white", font=ImageFont.load_default(size=22), anchor="mm")
    output = BytesIO()
    image.save(output, "PNG")
    return output.getvalue()


def reply(metadata, data=b""):
    header = json.dumps(dict(metadata, bytes=len(data))).encode()
    sys.stdout.buffer.write(header + b"\n" + data)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    count, note, previous = 0, "", b""
    opened = False
    for line in sys.stdin.buffer:
        req = json.loads(line)
        if req["op"] == "list":
            reply({"apps": [{"id": "counter", "name": "Window Seat · Counter"}]})
        elif req["op"] == "windows":
            reply({"windows": []})
        elif req["op"] == "open" and req.get("id") == "counter":
            opened = True
            reply({"name": "Window Seat · Counter", "control": True})
        elif req["op"] == "frame" and opened:
            info = {"width": 560, "height": 300, "format": "png"}
            for e in req.get("events", []):
                if e["type"] == "down" and 222 <= e["y"]*300 <= 274:
                    x = e["x"]*560
                    if 48 <= x < 272:
                        count -= 1
                    if 288 <= x < 512:
                        count += 1
                elif e["type"] == "text":
                    note += e["text"]
                elif e["type"] == "key":
                    if e["key"] == "Return":
                        count += 1
                    if e["key"] == "BackSpace":
                        note = note[:-1]
                elif e["type"] == "wheel":
                    count += e.get("amount", 0)
                elif e["type"] == "copy":
                    info["selection"] = note
            info["count"] = count
            data = render(count, note or "Ready")
            reply(info, b"" if data == previous else data)
            previous = data
        elif req["op"] == "close":
            break
        else:
            reply({"error": "Unknown app or operation"})
            break
