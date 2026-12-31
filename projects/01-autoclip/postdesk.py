"""A local editorial calendar. Nothing in this module uploads or schedules external actions."""

import argparse
import csv
import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

STATES = {"draft": "草稿", "scheduled": "已排期", "posted": "已手动发布", "cancelled": "已取消"}
FIELDS = ("id", "state", "post_at", "channel", "title", "caption")
TITLES = dict(zip(FIELDS, ("素材编号", "状态", "时间", "平台", "标题", "文案")))


def when(text):
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except (TypeError, AttributeError, ValueError) as exc:
        raise ValueError("时间格式示例 2027-01-02T18:30:00+08:00。") from exc
    if moment.tzinfo is None:
        raise ValueError("时间需要带时区，例如 +08:00。")
    return moment


def validate(row):
    if (
        not isinstance(row, dict)
        or set(row) != set(FIELDS) | {"uid"}
        or not all(isinstance(row[k], str) for k in FIELDS)
    ):
        raise ValueError("排期字段应为 " + "、".join(FIELDS))
    if not re.fullmatch(r"[a-f0-9]{32}", row["uid"]):
        raise ValueError("事件标识无效。")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,60}/(?:reel|clip-\d{2,3})", row["id"]):
        raise ValueError("无效素材编号。")
    if row["state"] not in STATES:
        raise ValueError("请选择草稿、已排期、已手动发布或已取消。")
    if not row["title"].strip() or "\n" in row["title"] or "\r" in row["title"]:
        raise ValueError("标题不能为空，也不能含换行。")
    if row["post_at"]:
        when(row["post_at"])
    elif row["state"] == "scheduled":
        raise ValueError("已排期的素材必须填写发布时间。")
    return row


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def records(root):
    if (root / "queue.json").is_file():
        tasks = load_json(root / "queue.json")["results"]
    elif (root / "timeline.json").is_file() and (root / "reel.mp4").is_file():
        tasks = [{"id": "single", "status": "ready"}]
    else:
        raise ValueError("请选择含有 queue.json 或合辑与 timeline.json 的成片目录。")
    result = {}
    for task in tasks:
        if task.get("status") != "ready":
            continue
        name = task["id"]
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,60}", name):
            raise ValueError("批次编号无效。")
        folder = root / name if (root / "queue.json").is_file() else root
        if not folder.resolve().is_relative_to(root.resolve()):
            raise ValueError("成片不在当前批次目录内。")
        clips = load_json(folder / "timeline.json")["clips"]
        for i, clip in enumerate([clips[0], *clips]):
            key = name + "/" + (f"clip-{i:02}" if i else "reel")
            at = task.get("post_at", "") if not i else ""
            row = {
                "id": key,
                "uid": uuid4().hex,
                "post_at": at,
                "state": "scheduled" if at else "draft",
                "channel": "",
                "title": clip.get("title") or key,
                "caption": clip.get("description", ""),
            }
            result[key] = validate(row)
    return result


def media_path(root, key):
    path = root / ((key if (root / "queue.json").is_file() else key.split("/")[1]) + ".mp4")
    if not path.resolve().is_relative_to(root.resolve()) or not path.is_file():
        raise ValueError("找不到当前目录中的成片。")
    return path


def edit(rows, key, patch):
    if key not in rows:
        raise ValueError("没有这个素材编号 " + key)
    if "id" in patch and patch["id"] != key:
        raise ValueError("不能改变素材编号。")
    row = validate({**rows[key], **patch})
    return {**rows, key: row}


def load(root):
    rows = records(root)
    file = root / "posts.json"
    if file.exists():
        rows = merge(rows, load_json(file))
    return rows


def merge(rows, incoming):
    if not isinstance(incoming, list):
        raise ValueError("排期 JSON 应为数组。")
    seen = set()
    changed = rows.copy()
    for item in incoming:
        key = validate(item)["id"]
        if key in seen:
            raise ValueError(f"素材重复 {key}")
        if key not in changed:
            raise ValueError(f"未找到素材 {key}")
        seen.add(key)
        changed[key] = item
    return changed


def conflicts(rows):
    events = {}
    clashes = set()
    for item in rows.values():
        if item["state"] == "scheduled" and item["channel"]:
            key = (item["channel"].strip().casefold(), when(item["post_at"]).astimezone(timezone.utc))
            if key in events:
                clashes.update([events[key], item["id"]])
            events[key] = item["id"]
    return clashes


def by_date(rows, monday=None, state=None):
    selected = [v for v in rows.values() if not state or v["state"] == state]
    if monday:
        monday -= timedelta(days=monday.weekday())
        selected = [
            v
            for v in selected
            if v["post_at"] and monday <= when(v["post_at"]).date() < monday + timedelta(days=7)
        ]
    return sorted(
        selected,
        key=lambda v: (
            when(v["post_at"]) if v["post_at"] else datetime.max.replace(tzinfo=timezone.utc),
            v["id"],
        ),
    )


def escape(value):
    return (
        value.replace("\\", "\\\\")
        .replace(",", "\\,")
        .replace(";", "\\;")
        .replace("\r", "")
        .replace("\n", "\\n")
    )


def folded(line):
    # Content lines in an iCalendar file are folded by bytes, not characters.
    out, chunk = [], ""
    for c in line:
        if len((chunk + c).encode()) > 75:
            out.append(chunk)
            chunk = " "
        chunk += c
    return "\r\n".join([*out, chunk])


def utc(moment):
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def calendar(rows):
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Akuya//Clip Desk//CN"]
    for record in by_date(rows, state="scheduled"):
        moment = when(record["post_at"])
        channel = record["channel"]
        summary = (f"[{channel}] " if channel else "") + record["title"]
        description = record["id"] + ".mp4\n" + record["caption"]
        lines.extend(
            [
                "BEGIN:VEVENT",
                "UID:" + record["uid"] + "@clip.local",
                "DTSTAMP:" + utc(datetime.now(timezone.utc)),
                "DTSTART:" + utc(moment),
                "DTEND:" + utc(moment + timedelta(minutes=15)),
                "SUMMARY:" + escape(summary),
                "DESCRIPTION:" + escape(description),
                "END:VEVENT",
            ]
        )
    lines.extend(["END:VCALENDAR", ""])
    return "\r\n".join(folded(line) for line in lines).encode()


def safe_cell(value):
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@", "'")) else value


def dump(rows, path):
    suffix = path.suffix.lower()
    if suffix == ".ics":
        path.write_bytes(calendar(rows))
    elif suffix == ".json":
        path.write_text(json.dumps(by_date(rows), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    elif suffix == ".csv":
        with path.open("w", encoding="utf-8-sig", newline="") as target:
            writer = csv.writer(target)
            writer.writerow(TITLES.values())
            for item in by_date(rows):
                values = {**item, "state": STATES[item["state"]]}
                writer.writerow([safe_cell(values[k]) for k in FIELDS])
    else:
        raise ValueError("支持导出 JSON、CSV、ICS。")


def import_ics(rows, path):
    """Read moved events from a calendar export. Never follow attendee, URL or alarm fields."""
    text = re.sub(r"\n[ \t]", "", path.read_text(encoding="utf-8-sig"))
    keys = {item["uid"] + "@clip.local": key for key, item in rows.items()}
    seen = set()
    revised = rows.copy()
    for body in re.findall(r"(?m)^BEGIN:VEVENT\n(.*?)^END:VEVENT$", text, re.DOTALL):
        fields = {}
        for line in body.splitlines():
            label, _, value = line.partition(":")
            field, _, params = label.partition(";")
            if field == "BEGIN":
                break
            fields[field] = value
            if field == "DTSTART":
                fields["tz"] = next(
                    (tag[5:].strip('"') for tag in params.split(";") if tag.startswith("TZID=")), ""
                )
        key = keys.get(fields.get("UID"))
        if not key:
            continue
        if key in seen or "RRULE" in fields:
            raise ValueError("只接受每份素材对应一个时间的日历事件。")
        seen.add(key)
        if revised[key]["state"] == "posted":
            continue
        if fields.get("STATUS") == "CANCELLED":
            revised = edit(revised, key, {"state": "cancelled"})
            continue
        start = fields.get("DTSTART", "")
        if start.endswith("Z"):
            moment = datetime.strptime(start, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        elif fields.get("tz"):
            try:
                zone = ZoneInfo(fields["tz"])
            except (ZoneInfoNotFoundError, ValueError) as exc:
                raise ValueError("无法识别日历时区 " + fields["tz"]) from exc
            moment = datetime.strptime(start, "%Y%m%dT%H%M%S").replace(tzinfo=zone)
        else:
            raise ValueError("日历事件的开始时间需要 UTC 或 TZID 时区。")
        previous = revised[key]["post_at"]
        if previous:
            moment = moment.astimezone(when(previous).tzinfo)
        revised = edit(revised, key, {"state": "scheduled", "post_at": moment.isoformat()})
    if not seen:
        raise ValueError("日历中没有当前项目导出的事件。")
    return revised


def import_file(rows, path):
    if path.suffix.lower() == ".ics":
        return import_ics(rows, path)
    if path.suffix.lower() == ".json":
        return merge(rows, load_json(path))
    if path.suffix.lower() != ".csv":
        raise ValueError("请导入本地 JSON、CSV 或 ICS。")
    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source)
        if next(reader, []) != list(TITLES.values()):
            raise ValueError("请保留导出 CSV 的列名与顺序。")
        incoming = []
        names = {name: state for state, name in STATES.items()}
        for fields in reader:
            if len(fields) != len(FIELDS):
                raise ValueError("CSV 列数不匹配。")
            item = {k: v.removeprefix("'") for k, v in zip(FIELDS, fields)}
            if item["id"] not in rows:
                raise ValueError("当前清单中没有这个素材。")
            item["uid"] = rows[item["id"]]["uid"]
            item["state"] = names.get(item["state"], item["state"])
            incoming.append(item)
    return merge(rows, incoming)


def save(root, rows):
    # Keep the authoritative edits separate from the batch processing log.
    for item in rows.values():
        validate(item)
    temp = root / "posts.tmp"
    temp.write_text(json.dumps(by_date(rows), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(root / "posts.json")
    dump(rows, root / "calendar.ics")


def main():
    parser = argparse.ArgumentParser(description="本地排期台，不连接发布账号。")
    parser.add_argument("folder", type=Path)
    action = parser.add_subparsers(dest="action", required=True)
    show = action.add_parser("list")
    show.add_argument("--week", type=date.fromisoformat, help="查看指定日期所在周")
    show.add_argument("--state", choices=STATES)
    change = action.add_parser("set")
    change.add_argument("id")
    change.add_argument("--at", dest="post_at")
    change.add_argument("--state", choices=STATES)
    for key in ("title", "caption", "channel"):
        change.add_argument("--" + key)
    for name in ("import", "export"):
        command = action.add_parser(name)
        command.add_argument("path", type=Path)
    args = parser.parse_args()
    root = args.folder
    rows = load(root)
    if args.action == "list":
        print(json.dumps(by_date(rows, args.week, args.state), ensure_ascii=False, indent=2))
    elif args.action == "set":
        keys = {k: getattr(args, k) for k in FIELDS[1:] if getattr(args, k) is not None}
        rows = edit(rows, args.id, keys)
        save(root, rows)
        print(json.dumps(rows[args.id], ensure_ascii=False))
    elif args.action == "import":
        rows = import_file(rows, args.path)
        save(root, rows)
        print(f"当前清单共 {len(rows)} 项。")
    elif args.action == "export":
        if args.path.exists():
            raise ValueError("请为导出的清单选择新文件名。")
        if args.path.suffix.lower() == ".ics" and not (root / "posts.json").is_file():
            save(root, rows)
        dump(rows, args.path)
        print(args.path)
    clashes = conflicts(rows)
    if clashes:
        print("同平台时间重合 " + "、".join(sorted(clashes)), file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError) as exc:
        sys.exit(str(exc))
