"""Three original illustrations for an offline visual-search test. No downloaded assets."""

import math
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw


def illustration(index, t=0.0):
    image = Image.new("RGB", (480, 320), ["#5faee8", "#ffcc82", "#6d8fcf"][index])
    draw = ImageDraw.Draw(image)
    if index == 0:
        draw.ellipse((327, 37, 417, 127), fill="#fff5be")
        draw.rectangle((0, 214, 480, 320), fill="#204e8a")
        for row in range(5):
            y = 220 + row * 21
            for x in range(-40, 510, 78):
                a = x + round(t * 20)
                draw.arc((a, y, a + 78, y + 15), 0, 180, fill="#91dfe7", width=3)
        x = 211 + round(38 * t)
        draw.polygon([(x - 128, 201), (x + 125, 201), (x + 84, 244), (x - 100, 244)], fill="#703229")
        draw.line((x - 112, 218, x + 109, 218), fill="#e2b46f", width=4)
        draw.rectangle((x - 5, 26, x + 5, 209), fill="#743a2b")
        draw.polygon([(x - 13, 49), (x - 13, 191), (x - 108, 191)], fill="#fffaf2")
        draw.polygon([(x + 11, 59), (x + 11, 191), (x + 113, 191)], fill="#fffaf2")
        draw.polygon([(x + 6, 27), (x + 62, 38), (x + 6, 49)], fill="#ed6139")
    if index == 1:
        draw.ellipse((320, 33, 417, 130), fill="#fff291")
        draw.polygon(
            [(0, 218), (58, 155), (109, 220), (335, 169), (480, 214), (480, 320), (0, 320)], fill="#cf7d50"
        )
        draw.ellipse((-70, 215, 670, 525), fill="#e7a655")
        for cx, cy, r in [(90, 222, 17), (364, 252, 12), (190, 295, 10), (310, 240, 6)]:
            draw.ellipse((cx - r, cy - r / 2, cx + r, cy + r / 2), fill="#a16a46")
        x = 220 + round(8 * t)
        draw.rounded_rectangle((x - 24, 46, x + 24, 270), radius=22, fill="#135f44")
        draw.rounded_rectangle((x - 93, 86, x - 61, 192), radius=16, fill="#135f44")
        draw.rounded_rectangle((x + 62, 114, x + 96, 212), radius=16, fill="#135f44")
        draw.rounded_rectangle((x - 88, 158, x + 10, 192), radius=14, fill="#135f44")
        draw.rounded_rectangle((x - 10, 178, x + 89, 212), radius=14, fill="#135f44")
        for dx, h in [(-10, 241), (4, 252), (16, 224)]:
            draw.line((x + dx, 69, x + dx, h), fill="#3f9362", width=4)
        for dx, dy in [(-25, 85), (-25, 204), (24, 99), (24, 130), (24, 237)]:
            draw.line((x + dx, dy, x + dx * 1.3, dy - 7), fill="#124630", width=2)
    if index == 2:
        draw.rectangle((0, 221, 480, 320), fill="#bb8559")
        draw.line((0, 272, 480, 272), fill="#f5dfc1", width=4)
        cx, cy = 224 + round(32 * t), 156 - round(19 * math.sin(math.pi * t))
        draw.ellipse((cx - 105, cy - 105, cx + 105, cy + 105), fill="#ef761b", outline="#382120", width=8)
        draw.line((cx, cy - 104, cx, cy + 104), fill="#382120", width=8)
        draw.line((cx - 104, cy, cx + 104, cy), fill="#382120", width=8)
        draw.arc((cx - 199, cy - 124, cx - 33, cy + 124), 309, 51, fill="#382120", width=8)
        draw.arc((cx + 33, cy - 124, cx + 199, cy + 124), 129, 231, fill="#382120", width=8)
    return image


def generate(video, order=(0, 1, 2)):
    with subprocess.Popen(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-n",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            "480x320",
            "-framerate",
            "12",
            "-i",
            "pipe:0",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            video,
        ],
        stdin=subprocess.PIPE,
    ) as proc:
        for scene in order:
            for frame in range(48):
                proc.stdin.write(illustration(scene, frame / 48).tobytes())
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError("生成示例失败，请检查 FFmpeg 或改用新文件名。")


if __name__ == "__main__":
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()
    root.mkdir(parents=True, exist_ok=True)
    generate(root / "scenes.mp4")
    illustration(0, 0.88).save(root / "boat.png")
