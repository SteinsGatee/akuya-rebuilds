"""Choose accessible semantic roles from the colours observed in a set of screens."""

import argparse
import json
from pathlib import Path
import re


def luminance(color):
    raw = color.lstrip("#")
    if len(raw) == 3:
        raw = "".join(c + c for c in raw)
    if not re.fullmatch("[a-fA-F0-9]{6}", raw):
        raise ValueError("颜色必须为不透明十六进制")

    def channel(text):
        value = int(text, 16) / 255
        return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4

    return sum(
        weight * channel(raw[i : i + 2]) for weight, i in zip((0.2126, 0.7152, 0.0722), (0, 2, 4))
    )


def contrast(a, b):
    low, high = sorted((luminance(a), luminance(b)))
    return (high + 0.05) / (low + 0.05)


def design(scan, brief):
    candidates = [c for c in scan["colors"] if re.fullmatch(r"#[\da-fA-F]{6}", c)]
    fixed = scan["variables"]

    def role(keys, default):
        return next(
            (fixed[k] for k in keys if re.fullmatch(r"#[\da-fA-F]{6}", fixed.get(k, ""))), default
        )

    paper = role(["--background", "--paper"], "#ffffff")
    collection = candidates + ["#000000", "#ffffff"]
    preferred = role(["--primary", "--route"], None)
    primary = preferred or next((c for c in collection if contrast(c, paper) >= 4.5), None)

    def text_over(background):
        return next(c for c in collection if contrast(c, background) >= 4.5)

    ink = text_over(paper)
    inverse = text_over(primary)
    colours = {
        "--primary": primary,
        "--primary-foreground": inverse,
        "--background": paper,
        "--foreground": ink,
    }
    checks = {"正文": round(contrast(ink, paper), 2), "主操作": round(contrast(inverse, primary), 2)}
    lines = [
        "# " + brief["title"],
        "",
        brief["direction"],
        "",
        "## 使用场景",
        "",
        "使用者是" + brief["audience"] + "。" + brief["purpose"],
        "",
        "## 颜色职责",
        "",
        f"- 正文用 `{ink}`，背景用 `{paper}`。亮度对比为 {checks['正文']}∶1。",
        f"- 主操作底色用 `{primary}`，文字用 `{inverse}`。亮度对比为 {checks['主操作']}∶1。",
        "- 主色用于需要行动的入口。选中态同时提供文字或形状变化，避免只靠色相传递信息。",
        "",
        "## 排版和操作",
        "",
    ]
    for field in ["font-size", "line-height", "gap", "padding", "border-radius"]:
        if field in scan["styles"] and scan["styles"][field]:
            lines.append("- `" + field + "` 可优先复用 " + ", ".join(list(scan["styles"][field])[:3]))
    lines.extend(
        ["- 检查小屏换行，键盘焦点必须清楚。主按钮触控区域至少 44 像素。", "", "## 逐页验收", ""]
    )
    for page in brief["pages"]:
        lines.append(
            "- " + page["title"] + "。" + page["goal"] + "检查" + "、".join(page["states"]) + "。"
        )
    if scan["conflicts"]:
        lines.extend(["", "## 逐页复核的冲突", ""])
        for key, variants in scan["conflicts"].items():
            lines.append(f"- {key} 有多个定义，保留原主题直到明确选定。" + ", ".join(variants))
    return {"variables": {**fixed, **colours}, "contrast": checks}, "\n".join(lines) + "\n"


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("tokens", type=Path)
    cli.add_argument("brief", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    values, text = design(json.loads(args.tokens.read_text()), json.loads(args.brief.read_text()))
    args.output.mkdir()
    (args.output / "tokens.json").write_text(
        json.dumps(values, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (args.output / "DESIGN.md").write_text(text, encoding="utf-8")
