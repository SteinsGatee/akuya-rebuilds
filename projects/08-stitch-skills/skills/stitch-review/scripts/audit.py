"""Inspect a saved screen without loading scripts, fonts, stylesheets or assets."""
import argparse
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import re


class Screen(HTMLParser):
    def __init__(self):
        super().__init__()
        self.titles, self.actions, self.issues = [], [], []
        self.capture = None
        self.styles = []
        self.style = False
        self.viewport = False
        self.ids = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        line = self.getpos()[0]
        if tag == "meta" and attrs.get("name") == "viewport":
            self.viewport = True
        if tag == "img" and "alt" not in attrs:
            self.issues.append(f"第 {line} 行图片缺少 alt")
        if attrs.get("id"):
            if attrs["id"] in self.ids:
                self.issues.append(f"第 {line} 行 id 重复 {attrs['id']}")
            self.ids.add(attrs["id"])
        if attrs.get("style"):
            self.styles.append(attrs["style"])
        if tag == "style":
            self.style = True
        if tag in ("h1", "h2", "h3", "button", "a"):
            self.capture = (tag, line, attrs.get("aria-label") or "", [])

    def handle_data(self, data):
        if self.style:
            self.styles.append(data)
        elif self.capture:
            self.capture[3].append(data)

    def handle_endtag(self, tag):
        if tag == "style":
            self.style = False
        if not self.capture or self.capture[0] != tag:
            return
        _, line, label, chunks = self.capture
        title = label or " ".join("".join(chunks).split())
        if not title:
            self.issues.append(f"第 {line} 行 {tag} 需要可读名称")
        elif tag in ("button", "a"):
            self.actions.append(title)
        else:
            self.titles.append({"level": int(tag[1:]), "text": title})
        self.capture = None

    def report(self):
        issues = list(self.issues)
        if not self.viewport:
            issues.append("缺少 viewport")
        if not any(h["level"] == 1 for h in self.titles):
            issues.append("缺少一级标题")
        styles = re.sub(r"/\*[\s\S]*?\*/", "", "\n".join(self.styles))
        values = Counter(c.lower() for c in re.findall(r"#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b", styles))
        tokens = dict(re.findall(r"(--[\w-]+)\s*:\s*([^;}]+)", styles))
        return {"headings": self.titles, "actions": self.actions, "variables": tokens, "colors": values, "issues": issues}


def inspect(html):
    screen = Screen()
    screen.feed(html)
    screen.close()
    return screen.report()


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("html", type=Path)
    print(json.dumps(inspect(cli.parse_args().html.read_text(encoding="utf-8")), ensure_ascii=False, indent=2))
