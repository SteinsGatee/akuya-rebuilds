"""A small, synchronous frame protocol. The transport is the host SSH client."""
import io
import json
from pathlib import Path
import re
import subprocess
import sys

from PIL import Image

HERE = Path(__file__).resolve().parent
ALIAS = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}")


def command(host, sample):
    if host:
        if not ALIAS.fullmatch(host):
            raise ValueError("请使用 SSH 配置中的主机别名")
        # All app IDs and window IDs travel as data over stdin. No app names,
        # input or clipboard contents are interpolated into a shell command.
        cmd = ["ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes",
               "-oConnectTimeout=10", host, ".local/bin/seat-host"]
        return cmd + (["--sample"] if sample else [])
    if not sample:
        raise ValueError("选择 --host <SSH 别名> 连接 Mac，或使用 --sample 运行本地示例")
    if sys.platform == "darwin":
        return [str(HERE / "build/seat-host"), "--sample"]
    return [sys.executable, str(HERE / "examples/counter.py")]


def fit(width, height, canvas_width, canvas_height):
    scale = min(canvas_width / width, canvas_height / height)
    w, h = max(1, round(width * scale)), max(1, round(height * scale))
    return (canvas_width-w)//2, (canvas_height-h)//2, w, h


def normalized(rect, x, y, *, clamp=False):
    left, top, width, height = rect
    u, v = (x-left)/max(1, width-1), (y-top)/max(1, height-1)
    if not clamp and not (0 <= u <= 1 and 0 <= v <= 1):
        return None
    return {"x": max(0, min(u, 1)), "y": max(0, min(v, 1))}


class Channel:
    def __init__(self, cmd):
        self.proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def request(self, op, **fields):
        wire = json.dumps(dict(op=op, **fields), ensure_ascii=False).encode("utf-8")
        self.proc.stdin.write(wire + b"\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline(65536)
        if not line:
            raise ConnectionError("窗口服务已断开，请检查 SSH 配置及 Mac 端的程序路径")
        info = json.loads(line)
        if "error" in info:
            raise RuntimeError(info["error"])
        length = info["bytes"]
        if not isinstance(length, int) or not 0 <= length <= 16 << 20:
            raise ValueError("无效窗口帧长度")
        frame = None
        if length:
            data = self.proc.stdout.read(length)
            if len(data) != length:
                raise ConnectionError("窗口画面未接收完整")
            with Image.open(io.BytesIO(data), formats=["JPEG", "PNG"]) as img:
                if img.size != (info["width"], info["height"]) or max(img.size) > 4096:
                    raise ValueError("窗口画面尺寸不匹配")
                frame = img.convert("RGB")
        return info, frame

    def close(self):
        if self.proc.poll() is None:
            try:
                self.proc.stdin.write(b'{"op":"close"}\n')
                self.proc.stdin.close()
                self.proc.wait(timeout=2)
            except (BrokenPipeError, OSError, subprocess.TimeoutExpired):
                self.proc.kill()
                self.proc.wait()
        self.proc.stdin.close()
        self.proc.stdout.close()
