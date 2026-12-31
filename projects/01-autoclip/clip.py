#!/usr/bin/env python3
"""Turn a video into clips, cover frames, a paper edit and a captioned reel."""

import argparse
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from highlights import choose, read_cues, splice_cues


def command(*args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        raise ValueError(f"{args[0]} 失败\n{result.stderr.strip()[-1000:]}")
    return result.stdout


def ffmpeg(*args):
    return command("ffmpeg", "-nostdin", "-loglevel", "error", "-y", *args)


def inspect(video):
    info = json.loads(command(
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration:stream=codec_type,codec_name,duration:stream_disposition=attached_pic",
        "-of", "json", video,
    ))
    streams = info["streams"]
    picture = next((s for s in streams if s["codec_type"] == "video"), None)
    if not picture or picture["disposition"].get("attached_pic"):
        raise ValueError("文件中没有可剪辑的视频画面。")
    duration = float(picture.get("duration", info["format"].get("duration", 0)))
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("无法获取视频时长。")
    return {
        "duration": duration,
        "audio": any(s["codec_type"] == "audio" for s in streams),
        "captions": next((i for i, s in enumerate(streams)
                          if s["codec_name"] in {"webvtt", "subrip", "mov_text", "ass", "ssa"}), None),
    }


def source_file(source, folder):
    if source.startswith(("https://", "http://")):
        if not shutil.which("yt-dlp"):
            raise ValueError("链接输入需要先安装 yt-dlp。")
        downloaded = command(
            "yt-dlp", "--ignore-config", "--no-playlist", "--print", "after_move:filepath",
            "-o", str(folder / "source.%(ext)s"), "--", source,
        )
        return Path(downloaded.strip()).resolve(strict=True)
    return Path(source).expanduser().resolve(strict=True)


def captions(video, info, args, folder):
    if args.subs:
        text = args.subs.read_text(encoding="utf-8-sig")
    elif args.transcribe:
        if not info["audio"]:
            raise ValueError("视频没有音轨，无法转录。")
        command("whisper", video, "--model", args.transcribe, "--output_dir", folder, "--output_format", "srt")
        text = (folder / (video.stem + ".srt")).read_text(encoding="utf-8-sig")
    elif info["captions"] is not None:
        text = ffmpeg("-i", video, "-map", f"0:{info['captions']}", "-f", "srt", "-")
    else:
        return []
    cues = read_cues(text)
    if not cues:
        raise ValueError("没有读到字幕时间码，请使用 UTF-8 编码的 SRT 或 WebVTT。")
    return cues


def check_plan(clips, duration):
    if not isinstance(clips, list) or not clips or len(clips) > 100:
        raise ValueError("剪辑表 clips 应含 1–100 个片段。")
    for clip in clips:
        values = [clip.get(k) for k in ("start", "end")] + [clip.get("focus", .5)]
        if not all(type(x) in (int, float) and math.isfinite(x) for x in values):
            raise ValueError("start、end 和 focus 应为数字。")
        a, b, focus = values
        if not (0 <= a < b <= duration and 0 <= focus <= 1):
            raise ValueError(f"时间或裁剪位置超出范围，视频长 {duration:g} 秒。")


def with_captions(src, dst, text):
    if not text:
        src.replace(dst)
        return
    subtitle = dst.with_suffix(".srt")
    subtitle.write_text(text, encoding="utf-8")
    ffmpeg("-i", src, "-i", subtitle, "-map", "0", "-map", "1:s:0", "-c", "copy",
           "-c:s", "mov_text", "-disposition:s:0", "default", "-movflags", "+faststart", dst)


def export(video, clips, cues, output, temp, portrait):
    concat = []
    for idx, clip in enumerate(clips, 1):
        path = temp / f"take-{idx:02}.mp4"
        start, end = clip["start"], clip["end"]
        focus = clip.get("focus", .5)
        scale = ("scale=720:1280:force_original_aspect_ratio=increase,"
                 f"crop=720:1280:x='clip(iw*{focus}-360,0,iw-720)':y=(ih-1280)/2"
                 if portrait else "pad=ceil(iw/2)*2:ceil(ih/2)*2")
        # Normalize the time base before stitching, including variable-rate phone video.
        ffmpeg("-ss", str(start), "-i", video, "-t", str(end - start),
               "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
               "-vf", scale + ",fps=30", "-c:v", "libx264", "-preset", "fast", "-crf", "19",
               "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", path)
        concat.extend([f"file '{path.name}'", f"duration {end - start:.6f}"])
        name = output / f"clip-{idx:02}.mp4"
        ffmpeg("-ss", str((end - start) / 2), "-i", path, "-frames:v", "1", "-q:v", "3",
               "-vf", "scale='min(iw,640)':-2", name.with_suffix(".jpg"))
        text = splice_cues(cues, [clip])
        if text:
            with_captions(path, name, text)
        else:
            shutil.copyfile(path, name)
    order = temp / "concat.txt"
    order.write_text("\n".join(concat) + "\n", encoding="ascii")
    reel = temp / "master.mp4"
    ffmpeg("-f", "concat", "-i", order, "-c", "copy", "-movflags", "+faststart", reel)
    with_captions(reel, output / "reel.mp4", splice_cues(cues, clips))


def run(args):
    args.out.parent.mkdir(parents=True, exist_ok=True)
    if args.out.exists():
        raise ValueError(f"输出目录已存在，请指定新目录，保留旧成片。{args.out}")
    with tempfile.TemporaryDirectory(dir=args.out.parent) as temp:
        temp = Path(temp)
        video = source_file(args.source, temp)
        info = inspect(video)
        cues = captions(video, info, args, temp)
        if args.plan:
            clips = json.loads(args.plan.read_text(encoding="utf-8"))["clips"]
        else:
            clips = choose(video, info, cues, args.length, args.count, args.keyword, args.model)
        check_plan(clips, info["duration"])
        for clip in clips:
            excerpt = " ".join(c.text for c in cues if c.end > clip["start"] and c.start < clip["end"])
            clip["excerpt"] = excerpt[:120]
        project = temp / "result"
        project.mkdir()
        if not args.analyze:
            export(video, clips, cues, project, temp, args.portrait)
        data = {"duration": info["duration"], "clips": clips}
        (project / "timeline.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        project.rename(args.out)
        print(json.dumps(data, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description="拾光 · 选高光、切片、合成字幕短片")
    parser.add_argument("source", help="本地视频或有权使用的链接")
    parser.add_argument("-o", "--out", type=Path, required=True, help="新建输出目录")
    parser.add_argument("--length", type=int, default=15, help="单条目标秒数，默认 15")
    parser.add_argument("--count", type=int, default=3, help="最多选几段，默认 3")
    parser.add_argument("--keyword", action="append", default=[], help="提高包含这个词的字幕的分数，可多次给出")
    subtitles = parser.add_mutually_exclusive_group()
    subtitles.add_argument("--subs", type=Path, help="SRT 或 WebVTT 路径")
    subtitles.add_argument("--transcribe", metavar="SIZE", help="用本地 whisper 命令转录，例如 small")
    parser.add_argument("--model", help="用指定模型给字幕打分，默认连接本机 Ollama")
    parser.add_argument("--portrait", action="store_true", help="按画面变化中心裁剪为 720 × 1280")
    parser.add_argument("--analyze", action="store_true", help="只写时间表")
    parser.add_argument("--plan", type=Path, help="直接按指定的 timeline.json 逐行剪辑")
    args = parser.parse_args()
    if not 1 <= args.count <= 100 or not 1 <= args.length <= 600:
        parser.error("请选 1–100 个片段，每段 1–600 秒。")
    try:
        run(args)
    except (ValueError, OSError, KeyError, IndexError, TypeError, AttributeError) as exc:
        sys.exit(f"拾光 · {exc}")


if __name__ == "__main__":
    main()
