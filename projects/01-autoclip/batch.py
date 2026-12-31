"""Batch clipping with isolated projects, a result index, and a local publication calendar."""

import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import sys

from clip import parser as clip_parser, run


def discover(folder):
    if not folder.is_dir():
        raise ValueError("需要录像目录。")
    jobs = []
    for video in sorted(folder.iterdir()):
        if video.suffix.lower() not in {".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v"} or not video.is_file():
            continue
        job = {"id": f"take-{len(jobs)+1:03}", "source": video.name}
        subtitle = next((p for p in (video.with_suffix(".srt"), video.with_suffix(".vtt")) if p.is_file()), None)
        if subtitle:
            job["subs"] = subtitle.name
        jobs.append(job)
    return jobs


def local(base, value):
    path = (base / value).resolve(strict=True)
    if not path.is_relative_to(base.resolve()):
        raise ValueError("文件必须位于工作目录内。")
    return path


def arguments(job, base, folder, *, offline=False):
    source = job["source"]
    if not isinstance(source, str):
        raise ValueError("source 须为路径或 URL。")
    if "://" not in source or offline:
        source = str(local(base, source))
    parser = clip_parser()
    args = parser.parse_args([source, "-o", str(folder)])
    for key, value in job.items():
        if key in {"id", "source", "post_at"}:
            continue
        if key == "out" or not hasattr(args, key):
            raise ValueError(f"未知参数 {key}")
        if offline and key in {"model", "capture", "vision", "asr", "transcribe", "copy", "translate"}:
            raise ValueError("本地工具不接入外部服务。")
        if key in {"subs", "plan"} or (key == "style" and str(value).lower().endswith((".json", ".zip"))):
            value = local(base, value)
        if key == "keyword" and (not isinstance(value, list) or not all(isinstance(v, str) for v in value)):
            raise ValueError("keyword 须为字符串数组。")
        if key == "style" and offline and not isinstance(value, Path):
            from styles import PROFILES
            if value not in PROFILES:
                raise ValueError("仅允许内置样式或工作目录内的样式文件。")
        setattr(args, key, value)
    return args


def utc(value):
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def escape(text):
    return text.replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;").replace("\r", "").replace("\n", "\\n")


def calendar(rows):
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Akuya//Clip Desk//CN"]
    for row in rows:
        if row["status"] != "ready" or not row.get("post_at"):
            continue
        moment = datetime.fromisoformat(row["post_at"].replace("Z", "+00:00"))
        lines.extend([
            "BEGIN:VEVENT", f"UID:{row['id']}-{utc(moment)}@clip.local", "DTSTAMP:"+utc(datetime.now(timezone.utc)),
            "DTSTART:"+utc(moment), "DTEND:"+utc(moment+timedelta(minutes=15)),
            "SUMMARY:"+escape(row["title"]), "DESCRIPTION:"+row["id"]+"/reel.mp4", "END:VEVENT",
        ])
    return "\r\n".join(lines + ["END:VCALENDAR", ""])


def batch(source, out, resume=False):
    if source.is_dir():
        base, jobs, defaults = source, discover(source), {}
    else:
        data = json.loads(source.read_text(encoding="utf-8"))
        base, jobs, defaults = source.parent, data["jobs"], data.get("defaults", {})
    if not isinstance(jobs, list) or not jobs:
        raise ValueError("没有可处理的任务。")
    names = [job["id"] for job in jobs]
    if len(set(names)) != len(names) or any(not re.fullmatch(r"[A-Za-z0-9_-]{1,60}", name) for name in names):
        raise ValueError("任务编号须唯一，只使用英文、数字、短横线或下划线。")
    index = out / "queue.json"
    if resume:
        previous = json.loads(index.read_text(encoding="utf-8"))
        if previous["jobs"] != jobs or previous["defaults"] != defaults:
            raise ValueError("任务清单已变动，请换用新目录。")
    out.mkdir(parents=True, exist_ok=resume)
    rows = []
    for job in jobs:
        entry = {**defaults, **job}
        name = job["id"]
        row = {"id": name}
        try:
            if "post_at" in entry:
                when = datetime.fromisoformat(entry["post_at"].replace("Z", "+00:00"))
                if when.tzinfo is None:
                    raise ValueError("排期请填写带时区的时间。")
                row["post_at"] = entry["post_at"]
            target = out / name
            timeline = target / "timeline.json"
            if resume and timeline.is_file() and (entry.get("analyze") or (target / "reel.mp4").is_file()):
                result = json.loads(timeline.read_text(encoding="utf-8"))
            else:
                result = run(arguments(entry, base, target))
            row.update(status="analyzed" if entry.get("analyze") else "ready",
                       title=result["clips"][0]["title"], clips=len(result["clips"]))
        except Exception as error:
            # The next item is an independent recording. Persist the failing item and its error.
            row.update(status="failed", error=str(error))
        rows.append(row)
        payload = {"jobs": jobs, "defaults": defaults, "results": rows}
        temp = out / "queue.tmp"
        temp.write_text(json.dumps(payload, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
        temp.replace(index)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    (out / "calendar.ics").write_bytes(calendar(rows).encode("utf-8"))
    return rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="批量剪辑本地录像目录或 JSON 清单")
    parser.add_argument("source", type=Path)
    parser.add_argument("-o", "--out", type=Path, required=True)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    try:
        rows = batch(args.source, args.out, args.resume)
        sys.exit(int(any(row["status"] == "failed" for row in rows)))
    except (OSError, KeyError, ValueError, TypeError) as exc:
        sys.exit(str(exc))
