"""Shot-by-shot tracking and FFmpeg video geometry."""

import math
from pathlib import Path

from highlights import raw_chunks


def centers(video, start, end, mode):
    if mode == "motion":
        # Dense edges plus local changes keep a detailed moving subject in frame even
        # when a bright sky or a uniform background also moves across the picture.
        width, height = 80, 48
        args = ["-map", "0:v:0", "-vf", f"fps=2,scale={width}:{height}", "-f", "rawvideo", "-pix_fmt", "gray"]
        last, result = None, []
        for frame in raw_chunks(video, args, width * height, (start, end)):
            fields = [0.] * width
            for i in range(width+1, len(frame)-width-1):
                x, y = i % width, i // width
                if not 1 <= x < width-1:
                    continue
                edges = abs(frame[i-1]-frame[i+1]) + abs(frame[i-width]-frame[i+width])
                delta = abs(frame[i]-last[i]) if last else 0
                fields[x] += edges * (.3 + min(1, delta/80)) * (1 - abs(2*y/height - 1)*.4)
            def saliency(x):
                return sum(fields[k]*(14-abs(x-k)) for k in range(max(0, x-13), min(width, x+14)))
            best = max(range(width), key=saliency)
            result.append((best+.5)/width if max(fields)>10 else None)
            last = frame
        return result
    if mode != "face":
        raise ValueError("跟踪方式可选 motion、face。")
    try:
        import cv2
        import numpy as np
    except ImportError as exc:
        raise ValueError("人脸构图需要 opencv-python-headless 4.x。") from exc
    if not hasattr(cv2, "CascadeClassifier"):
        raise ValueError("请使用 OpenCV 4.x，当前版本没有级联检测器。")
    detector = cv2.CascadeClassifier(str(Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"))
    args = ["-map", "0:v:0", "-vf", "fps=2,scale=384:216:force_original_aspect_ratio=decrease,"
            "pad=384:216:(ow-iw)/2:(oh-ih)/2", "-f", "rawvideo", "-pix_fmt", "gray"]
    result = []
    for data in raw_chunks(video, args, 384 * 216, (start, end)):
        pixels = np.frombuffer(data, np.uint8).reshape(216, 384)
        faces = detector.detectMultiScale(pixels, 1.12, 4, minSize=(20, 20))
        if len(faces):
            x, _, width, _ = max(faces, key=lambda box: box[2] * box[3])
            result.append(float((x + width / 2) / 384))
        else:
            result.append(None)
    return result


def follow(video, clip, mode, source_size):
    """Low-pass position, cap lateral movement and bound the number of FFmpeg keys."""
    start, end = clip["start"], clip["end"]
    data = centers(video, start, end, mode)
    last = clip.get("focus", .5)
    step = max(2, math.ceil(len(data) / 60))
    keys = []
    for i in range(0, len(data), step):
        valid = [x for x in data[i:i+step] if x is not None]
        if valid:
            target = sum(valid) / len(valid)
            if mode == "face":
                width, height = source_size
                target = .5 + (target - .5) * max(1, height * 16 / (9 * width))
            target = min(1, max(0, target))
            last = target if not keys else last + max(-.18, min(.18, .66 * (target-last)))
        keys.append([i / 2, round(last, 4)])
    return keys


def focus_at(clip, time):
    keys = clip.get("track")
    if not keys:
        return clip.get("focus", .5)
    for (a, x), (b, y) in zip(keys, keys[1:]):
        if time <= b:
            return x + (y-x) * (time-a) / (b-a)
    return keys[-1][1]


def pan(clip):
    track = clip.get("track") or [[0, clip.get("focus", .5)]]
    if not isinstance(track, list) or len(track) > 120:
        raise ValueError("每段最多 120 个跟踪点。")
    values = []
    for key in track:
        if (not isinstance(key, list) or len(key) != 2 or
                not all(type(v) in (float, int) and math.isfinite(v) for v in key)):
            raise ValueError("跟踪点写为 [段内秒数, 横向比例]。")
        t, x = key
        if not 0 <= x <= 1 or (not values and t != 0) or (values and t <= values[-1][0]):
            raise ValueError("跟踪时间应从 0 递增，横向比例为 0–1。")
        values.append((t, x))
    result = str(values[0][1])
    for (a, x), (b, y) in zip(values, values[1:]):
        result += f"+({y-x:.5f})*clip((t-{a})/{b-a},0,1)"
    return result


def geometry(layout, dimensions, clip):
    w, h = dimensions
    if layout == "original":
        return "pad=ceil(iw/2)*2:ceil(ih/2)*2", (w + w % 2, h + h % 2)
    if layout == "split":
        return (
            "split=2[l][r];"
            "[l]scale=720:640:force_original_aspect_ratio=increase,crop=720:640:x=(iw-720)*.08[a];"
            "[r]scale=720:640:force_original_aspect_ratio=increase,crop=720:640:x=(iw-720)*.92[b];"
            "[a][b]vstack=inputs=2", (720, 1280),
        )
    if layout not in ("portrait", "square"):
        raise ValueError("未知画幅。")
    height = 1280 if layout == "portrait" else 720
    return (
        f"scale=720:{height}:force_original_aspect_ratio=increase,"
        f"crop=720:{height}:x='clip(iw*({pan(clip)})-360,0,iw-720)':y=(ih-{height})/2",
        (720, height),
    )
