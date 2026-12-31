"""Generate reviewed local HTML copies and the ordered V2 plan to synchronize the theme."""

import argparse
import json
from pathlib import Path
import re


def style(variables):
    declarations = []
    for key, value in variables.items():
        if not re.fullmatch(r"--[a-zA-Z0-9_-]+", key) or not re.fullmatch(
            r"(?:#[\da-fA-F]{3,8}|-?[\d.]+(?:px|rem|em|%)?)", value.strip()
        ):
            raise ValueError("只自动写入颜色和尺寸变量，需先确认 " + key)
        declarations.append(f"  {key}: {value};")
    css = ":root {\n" + "\n".join(declarations) + "\n}\n"
    if "--background" in variables and "--foreground" in variables:
        css += "body {background-color:var(--background);color:var(--foreground)}\n"
    if "--primary" in variables and "--primary-foreground" in variables:
        css += "button:not(:disabled){background-color:var(--primary);color:var(--primary-foreground);min-height:44px}\n"
        css += ":focus-visible{outline:3px solid var(--primary);outline-offset:3px}\n"
    return css


def theme_plan(site, design, create):
    project = site["project"]

    def task(name, **arguments):
        return {"name": name, "arguments": {"projectId": project, **arguments}}

    requests = [
        task("file_save", files=[{"path": "DESIGN.md", "mimeType": "text/markdown", "content": design}])
    ]
    if create:
        requests.append(
            task("canvas_add", sourceType="DESIGN_SYSTEM", sourceUri="DESIGN.md", title=site["title"])
        )
    pages = [p["canvasNodeId"] for p in site["pages"] if p.get("canvasNodeId")]
    if pages:
        requests.append(
            task(
                "conversation_send_message",
                text="按 DESIGN.md 统一界面主题，保留原有内容、操作及导航。",
                canvasNodeIds=pages,
                contextPaths=["DESIGN.md"],
            )
        )
    requests.extend([task("file_get", paths=["DESIGN.md"]), task("canvas_list")])
    return requests


def apply(site, theme, screens, out, create=False):
    data = json.loads((theme / "tokens.json").read_text(encoding="utf-8"))
    design = (theme / "DESIGN.md").read_text(encoding="utf-8")
    css = style(data["variables"])
    pages = {}
    for page in site["pages"]:
        slug = page["id"]
        if not re.fullmatch("[a-z][a-z0-9-]*", slug):
            raise ValueError("页面 ID 不合法")
        file = screens / (slug + ".html")
        if file.is_symlink():
            raise ValueError("仅支持常规页面")
        html = file.read_text(encoding="utf-8")
        insert = re.search(r"</head\s*>|</body\s*>|</html\s*>", html, re.I)
        at = insert.start() if insert else len(html)
        pages[file.name] = html[:at] + "<style data-stitch-theme>\n" + css + "</style>\n" + html[at:]
    out.mkdir()
    (out / "theme.css").write_text(css, encoding="utf-8")
    (out / "theme-plan.json").write_text(
        json.dumps(theme_plan(site, design, create), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    for name, html in pages.items():
        (out / name).write_text(html, encoding="utf-8")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for key in ("manifest", "theme", "screens", "out"):
        cli.add_argument(key, type=Path)
    cli.add_argument("--create", action="store_true", help="首次添加设计系统画布节点")
    args = cli.parse_args()
    apply(json.loads(args.manifest.read_text()), args.theme, args.screens, args.out, args.create)
