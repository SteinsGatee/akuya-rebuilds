"""Plan a single edit or a set of independent design alternatives without contacting Stitch."""

import argparse
import json
from pathlib import Path


def request(spec):
    project = spec["project"]
    node = spec["screen"]
    prompt = spec["change"].strip()
    if not prompt or not project or not node:
        raise ValueError("需要已有项目、屏幕和具体改动")
    count = spec.get("count", 1)
    if type(count) is not int or not 1 <= count <= 5:
        raise ValueError("变体数量应为 1 到 5")
    if spec.get("preserve"):
        prompt += "\n以下内容保持不变：" + "、".join(spec["preserve"]) + "。"
    aspect = spec.get("aspect", "LAYOUT")
    if aspect not in ("LAYOUT", "COLOR_SCHEME", "IMAGES", "TEXT_FONT", "TEXT_CONTENT"):
        raise ValueError("未知变体维度")
    variant = spec["mode"] == "variants"
    if spec["mode"] not in ("variants", "edit"):
        raise ValueError("操作限 edit 或 variants")
    if spec["api"] == "v2":
        text = (f"创建 {count} 份独立设计，分别探索 {aspect}，保留原稿。\n" if variant else "") + prompt
        return {
            "name": "conversation_send_message",
            "arguments": {"projectId": project, "canvasNodeIds": [node], "text": text},
        }
    if spec["api"] != "v1":
        raise ValueError("api 应为 v1 或 v2")
    args = {"projectId": project, "selectedScreenIds": [node], "prompt": prompt}
    if variant:
        args["variantOptions"] = {"variantCount": count, "creativeRange": "EXPLORE", "aspects": [aspect]}
    return {"name": "generate_variants" if variant else "edit_screens", "arguments": args}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("spec", type=Path)
    print(
        json.dumps(
            request(json.loads(parser.parse_args().spec.read_text())), ensure_ascii=False, indent=2
        )
    )
