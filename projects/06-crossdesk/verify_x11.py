"""Exercise actual capture and mouse delivery in a private Xvfb process only."""

import os
import subprocess
import sys
import time
from io import BytesIO

from PIL import Image

if sys.argv[1:] != ["--inside-display"]:
    subprocess.run(
        [
            "xvfb-run",
            "-a",
            "-s",
            "-screen 0 800x600x24",
            sys.executable,
            __file__,
            "--inside-display",
        ],
        check=True,
    )
    sys.exit()

if "xvfb-run" not in os.environ.get("XAUTHORITY", ""):
    sys.exit("Run python3 verify_x11.py to create a separate virtual display")

import tkinter as tk

from desktop import Controls, Desktop

window = tk.Tk()
window.overrideredirect(True)
window.geometry("800x600+0+0")
window.configure(bg="#d43121")
window.bind("<Button-1>", lambda e: window.configure(bg="#0055dd"))
window.update()
desk = Desktop(True)
controls = Controls(desk)


def pixel():
    return Image.open(BytesIO(desk.frame())).getpixel((400, 300))


try:
    assert pixel()[0] > 190
    controls.event(dict(kind="move", x=0.5, y=0.5))
    controls.event(dict(kind="button", value=0, down=True))
    controls.event(dict(kind="button", value=0, down=False))
    for _ in range(40):
        window.update()
        if pixel()[2] > 190:
            break
        time.sleep(0.025)
    assert pixel()[2] > 190
    print("Xvfb: native mouse changed Tk window from red to blue, verified by JPEG capture")
finally:
    controls.reset()
    desk.close()
    window.destroy()
