"""Derive DESIGN.md and importable CSS variables from source or exported screens."""
from collections import Counter, defaultdict
from pathlib import Path
import argparse
import json
import re

EXTS = {".css",".scss",".html",".vue",".svelte",".jsx",".tsx"}
EXCLUDE = {"node_modules","dist","build","target",".git",".venv"}
FIELDS = ("font-family","font-size","font-weight","line-height","border-radius","gap","padding","box-shadow")


def scan(folder):
    paths = [folder] if folder.is_file() else sorted(folder.rglob("*"))
    tokens = defaultdict(lambda:defaultdict(list))
    styles, colors = defaultdict(Counter), Counter()
    sources = []
    for path in paths:
        if EXCLUDE.intersection(path.parts) or path.suffix not in EXTS or path.is_symlink() or not path.is_file():
            continue
        source = path.read_text(encoding="utf-8")
        name = path.name if folder.is_file() else str(path.relative_to(folder))
        sources.append(name)
        source = re.sub(r"/\*[\s\S]*?\*/", "", source)
        for key,value in re.findall(r"(--[\w-]+)\s*:\s*([^;}\"<\n]+)",source):
            tokens[key][value.strip()].append(name)
        for field in FIELDS:
            for value in re.findall(r"(?<![\w-])"+field+r"\s*:\s*([^;}\"<\n]+)",source):
                styles[field][value.strip()] += 1
        for color in re.findall(r"(?<=[\s:,()])#[\da-fA-F]{3,8}\b",source):
            if len(color) in (4,5,7,9):
                colors[color.lower()] += 1
    if not sources:
        raise ValueError("未找到可读的前端源文件")
    stable = {key:next(iter(values)) for key,values in tokens.items() if len(values)==1}
    conflicts = {key:values for key,values in tokens.items() if len(values)>1}
    return {"variables":stable,"conflicts":conflicts,"colors":dict(colors.most_common()),
            "styles":{key:dict(counts.most_common(8)) for key,counts in styles.items()},"sources":sources}


def render(result):
    lines = ["# 设计约定","",f"扫描 {len(result['sources'])} 份源码，保留各页面取值一致的变量。","",
             "## 颜色与职责",""]
    for key, value in result["variables"].items():
        lines.append(f"- `{key}` 对应 `{value}`")
    for color, count in result["colors"].items():
        lines.append(f"- `{color}` 出现 {count} 次")
    lines.extend(["","## 字体、轮廓和节奏",""])
    for name, values in result["styles"].items():
        if values:
            lines.append(f"- `{name}` 常用值为 " + "、".join(f"`{k}`" for k in values))
    if result["conflicts"]:
        lines.extend(["","## 需要逐页确认的变量",""])
        for key, variants in result["conflicts"].items():
            lines.append(f"- `{key}` 取值不一致，先核对不同主题或状态的用途。")
            for value, files in variants.items():
                lines.append(f"  - `{value}` 用于 "+", ".join(files))
    lines.extend(["","## 应用前复核","",
                  "在目标页面核对正文和操作的实际对比度，保持焦点可见。需要调整主题时，给冲突变量明确作用域。",""])
    return "\n".join(lines)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("output",type=Path)
    args = cli.parse_args()
    try:
        values = scan(args.source)
        args.output.mkdir()
        (args.output/"tokens.json").write_text(json.dumps(values,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        (args.output/"tokens.css").write_text(":root {\n"+"".join(f"  {k}: {v};\n" for k,v in values["variables"].items())+"}\n",encoding="utf-8")
        (args.output/"DESIGN.md").write_text(render(values),encoding="utf-8")
        print(args.output/"DESIGN.md")
    except (ValueError,OSError) as e:
        cli.error(str(e))
