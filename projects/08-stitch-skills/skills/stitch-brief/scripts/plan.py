"""Turn a single-screen design brief into a reviewable tool call. No network."""
import argparse
import json
from pathlib import Path
import re


def make_plan(brief):
    if not isinstance(brief, dict):
        raise ValueError("简报需要 JSON 对象")
    for field in ("project", "audience", "task", "title", "action", "device", "direction"):
        if not isinstance(brief.get(field), str) or not brief[field].strip():
            raise ValueError("缺少 " + field)
    project = brief["project"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", project):
        raise ValueError("project 应为独立项目 ID")
    if brief["device"] not in ("DESKTOP", "MOBILE", "TABLET"):
        raise ValueError("device 应为 DESKTOP、MOBILE 或 TABLET")
    for field in ("sections", "states"):
        if not isinstance(brief.get(field), list) or not brief[field] or not all(
            isinstance(s, str) and s.strip() for s in brief[field]
        ):
            raise ValueError(field + " 应为非空字符串列表")
    prompt = "\n".join([
        f"设计一张 {brief['device']} 界面，标题用「{brief['title']}」。",
        f"使用者是{brief['audience']}，本页需要完成{brief['task']}。",
        f"唯一主操作写「{brief['action']}」。",
        "按阅读顺序组织内容",
        *[f"{i}. {x}" for i, x in enumerate(brief["sections"], 1)],
        "同时说明这些状态的反馈方式 " + "、".join(brief["states"]) + "。",
        "视觉要求 " + brief["direction"],
        "保留控件标签、键盘焦点和触控空间。使用简报中已有的真实文案。",
    ])
    version = brief.get("api", "v1")
    if version == "v2":
        return {"name": "conversation_send_message", "arguments": {"projectId": project, "text": prompt}}
    if version == "v1":
        return {"name": "generate_screen_from_text", "arguments": {
            "projectId": project, "prompt": prompt, "deviceType": brief["device"]}}
    raise ValueError("api 应为 v1 或 v2")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("brief", type=Path)
    args = cli.parse_args()
    try:
        print(json.dumps(make_plan(json.loads(args.brief.read_text(encoding="utf-8"))), ensure_ascii=False, indent=2))
    except (ValueError, OSError) as e:
        cli.error(str(e))
