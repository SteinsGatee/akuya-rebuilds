"""Generate an original 12-second silent pixel cartoon, no asset downloads."""
import math
from pathlib import Path
import random
import subprocess
import sys


def generate(output):
    rng = random.Random(12)
    stars = [(rng.randrange(160), rng.randrange(90), rng.random()) for _ in range(87)]
    fps = 20
    with subprocess.Popen([
        "ffmpeg", "-loglevel", "error", "-n", "-f", "rawvideo", "-pixel_format", "rgb24",
        "-video_size", "160x90", "-framerate", str(fps), "-i", "-", "-vf", "scale=640:360:flags=neighbor",
        "-pix_fmt", "yuv420p", "-vcodec", "libx264", output,
    ], stdin=subprocess.PIPE) as video:
        for frame in range(fps * 12):
            t = frame / fps
            rgb = bytearray(bytes.fromhex("151738") * 160 * 90)

            def rect(x, y, w, h, color):
                lo, hi = max(0, int(x)), min(160, int(x + w))
                if hi <= lo:
                    return
                row = bytes.fromhex(color) * (hi - lo)
                for j in range(max(0, int(y)), min(90, int(y + h))):
                    rgb[(j * 160 + lo) * 3:(j * 160 + hi) * 3] = row

            rise = max(0, min(1, (t - 2.5) / 2))
            for x, y, m in stars:
                rect(x, (y + rise * 110 * m + t * m) % 90, 1, 1, "fff4de" if m > .6 else "6f69bc")
            for i in range(42):
                width = int(math.sqrt(21**2 - (i - 21)**2))
                rect(127 - width, i - 6 + rise * 16, width * 2, 1, "ffd18f")
            rect(110, 24, 6, 2, "ebb17c")
            rect(121, 18, 5, 4, "ebb17c")
            rect(127, 16, 3, 2, "ebb17c")
            rect(0, 77 + rise * 25, 160, 14, "7970ac")
            x, y = int(64 + 3 * math.sin(3 * t) * rise), int(59 - 30 * rise + 2 * math.cos(t * 4) * rise)
            if t >= 2.5:
                for i in range(19):
                    w = (19 - i) // 4
                    rect(x - w + rng.randrange(-1, 2), y + 11 + i, 2 * w, 1, "ff7140" if i > 8 else "ffe194")
            for i in range(12):
                rect(x - i // 2, y - 13 + i, 1 + 2 * (i // 2), 1, "fc7357" if i < 7 else "f7ece7")
            rect(x - 5, y - 2, 11, 14, "f7ece7")
            rect(x - 3, y - 1, 7, 7, "1f3460")
            rect(x - 2, y, 5, 5, "65deeb")
            rect(x - 2, y, 2, 2, "ffffff")
            for i in range(7):
                rect(x - 6 - i // 2, y + 5 + i, 2 + i // 2, 1, "fc7357")
                rect(x + 5, y + 5 + i, 2 + i // 2, 1, "fc7357")
            if 8 <= t <= 10:
                for j in range(16):
                    x = 160 - (t - 8) * 117 + j % 4 * 24 + math.sin(j) * 50
                    y = (t - 8) * 50 + j // 4 * 21 - 56
                    for k in range(9):
                        rect(x + 2 * k, y - k, 3, 2 if k < 4 else 1, "fff7db" if k < 2 else "d67987")
            video.stdin.write(rgb)
        video.stdin.close()
        if video.wait():
            raise SystemExit("请选择尚未使用的输出文件名。")


if __name__ == "__main__":
    generate(Path(sys.argv[1] if len(sys.argv) > 1 else "flight.mp4"))
