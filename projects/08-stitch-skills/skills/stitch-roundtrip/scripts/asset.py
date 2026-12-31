"""Prepare binary or document uploads for Stitch's REST batchCreate operation. Sending is explicit."""

import argparse
import base64
import json
import os
import re
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler


class Direct(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def mime(blob, suffix):
    if blob.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if blob.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if blob[:4] == b"RIFF" and blob[8:12] == b"WEBP":
        return "image/webp"
    if suffix.lower() in (".html", ".md"):
        blob.decode("utf-8")
        return "text/html" if suffix.lower() == ".html" else "text/markdown"
    raise ValueError("仅支持 PNG、JPEG、WebP、HTML 和 Markdown")


def plan(project, files):
    if not files or not re.fullmatch(r"[\w-]+", project):
        raise ValueError("需要项目 ID 和至少一个文件")
    items = []
    for path in files:
        raw = path.read_bytes()
        m = mime(raw, path.suffix)
        image = m.startswith("image/")
        slot = "screenshot" if image else "htmlCode"
        payload = {"mimeType": m, "fileContentBase64": base64.b64encode(raw).decode("ascii")}
        screen = {
            slot: payload,
            "title": path.stem,
            "isCreatedByClient": True,
            "screenType": "IMAGE" if image else "DOCUMENT",
        }
        if not image:
            screen["generatedBy"] = "UserUploadedHtml" if m == "text/html" else "UserUploadedDesignMd"
        items.append({"screen": screen})
    return {"parent": "projects/" + project, "requests": items, "createScreenInstances": True}


def send(payload, key, opener):
    path = payload["parent"]
    if (
        not re.fullmatch(r"projects/[\w-]+", path)
        or path in ("projects/draft", "projects/demo123")
        or not key
    ):
        raise ValueError("请使用自己的项目 ID 和 STITCH_API_KEY")
    req = Request(
        "https://stitch.googleapis.com/v1/" + path + "/screens:batchCreate",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "X-Goog-Api-Key": key},
    )
    with opener.open(req, timeout=120) as res:
        return json.load(res)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    modes = cli.add_subparsers(dest="mode", required=True)
    pack = modes.add_parser("plan")
    pack.add_argument("project")
    pack.add_argument("files", type=Path, nargs="+")
    post = modes.add_parser("send")
    post.add_argument("request", type=Path)
    opts = cli.parse_args()
    try:
        if opts.mode == "plan":
            data = plan(opts.project, opts.files)
        else:
            data = send(
                json.loads(opts.request.read_text()), os.getenv("STITCH_API_KEY"), build_opener(Direct())
            )
        print(json.dumps(data, ensure_ascii=False, indent=2))
    except (KeyError, ValueError, OSError) as err:
        cli.error(str(err))
