"""Read-only team catalog. Explicitly declared documentation only, never executable content."""

import json
from pathlib import Path
import re
import shutil

from protocols import Fault, clean, need


def valid_id(name):
    return isinstance(name, str) and len(name) <= 64 and bool(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name))


def local_file(root, relative):
    """Do not traverse even an intermediate symlink in a shared directory."""
    name = Path(relative)
    need(not name.is_absolute() and ".." not in name.parts, "必须使用目录内的相对路径")
    file = root
    for part in name.parts:
        file = file / part
        need(not file.is_symlink(), "目录与文件不能是符号链接")
    need(file.is_file(), "找不到指定文件")
    return file


def allowed_entry(path):
    return path == "SKILL.md" or bool(
        re.fullmatch(r"(?:examples|references)/[a-zA-Z0-9_-]+\.(?:json|md|txt)", path)
    )


def validate_package(name, files):
    need(valid_id(name) and isinstance(files, dict) and "SKILL.md" in files, "无效的技能名或缺少 SKILL.md")
    size = 0
    for path, text in files.items():
        need(allowed_entry(path), "仅支持 SKILL.md 与 examples、references 中明确列出的文本文件")
        need(isinstance(text, str) and "\x00" not in text, "技能包需要 UTF-8 文本")
        if path.endswith(".json"):
            json.loads(text)
        size += len(text.encode("utf-8"))
    need(size <= 524288, "技能文档与样例不能超过 512 KiB")
    front = re.fullmatch(r"---\n(.+?)\n---\n(.+)", files["SKILL.md"].replace("\r\n", "\n"), re.S)
    need(front and front[2].strip(), "需要 YAML 头部和正文")
    entries = {}
    for line in front[1].splitlines():
        key, separator, value = line.partition(":")
        need(
            separator and key in ("name", "description", "license") and key not in entries,
            "本地目录使用单行 name、description 和可选 license",
        )
        entries[key] = value.strip().strip("\"'")
    need(
        entries.get("name") == name and 1 <= len(entries.get("description", "")) <= 1024, "技能名或说明不匹配"
    )
    return entries["description"]


class Catalog:
    def __init__(self, root, config, clients, teams, secrets):
        self.skills = {}
        self.clients = clients
        self.secrets = secrets
        for name, definition in config.get("skills", {}).items():
            need(
                valid_id(name)
                and isinstance(definition, dict)
                and set(definition) <= {"team", "tools", "include"},
                "技能仅接受 team、tools 和 include 设置",
            )
            team = definition["team"]
            required = definition.get("tools", [])
            need(
                team in teams and isinstance(required, list) and set(required) <= set(teams[team]["allow"]),
                "技能依赖的工具必须属于该团队",
            )
            include = definition.get("include", [])
            need(
                isinstance(include, list) and all(isinstance(f, str) for f in include), "include 需要路径列表"
            )
            docs = {}
            for entry in ["SKILL.md", *include]:
                need(allowed_entry(entry) and entry not in docs, "技能文件重复或不在允许范围")
                file = local_file(root, Path("skills") / name / entry)
                need(not file.stat().st_mode & 0o111, "不可发布可执行文件")
                docs[entry] = file.read_text(encoding="utf-8")
            details = {
                "name": name,
                "team": team,
                "description": validate_package(name, docs),
                "tools": required,
                "files": docs,
            }
            self.skills[name] = clean(details, secrets)
        for policy in teams.values():
            ids = policy.get("local_ids", [])
            need(isinstance(ids, list) and all(valid_id(i) for i in ids), "团队本机工具标识无效")
        for spec in clients.values():
            permitted = spec.get("skills", [])
            need(
                isinstance(permitted, list)
                and all(
                    name in self.skills and self.skills[name]["team"] == spec.get("team")
                    for name in permitted
                ),
                "成员不能访问其他团队或未登记的技能",
            )
            local_ids = spec.get("local_ids", [])
            need(
                isinstance(local_ids, list)
                and set(local_ids) <= set(teams.get(spec.get("team"), {}).get("local_ids", [])),
                "成员本机工具超出团队授权",
            )

    def list(self, client, query=""):
        spec = self.clients[client]
        result = []
        for name in spec.get("skills", []):
            skill = self.skills[name]
            if not set(skill["tools"]) <= set(spec["allow"]):
                continue
            summary = {k: v for k, v in skill.items() if k != "files"}
            if query.casefold() in (name + " " + summary["description"]).casefold():
                result.append(summary)
        return result

    def get(self, client, name):
        if not any(item["name"] == name for item in self.list(client)):
            raise Fault(404, "unknown_skill", "当前成员没有这个技能")
        return self.skills[name]

    def grants(self, client):
        spec = self.clients[client]
        # This response is a list of labels only. Program paths are local client configuration.
        return clean(
            {"member": client, "team": spec.get("team"), "local_ids": spec.get("local_ids", [])}, self.secrets
        )

    def resources(self, client):
        return [
            {
                "name": s["name"],
                "description": s["description"],
                "mimeType": "text/markdown",
                "uri": "relay://skills/" + s["name"] + "/SKILL.md",
            }
            for s in self.list(client)
        ]

    def resource(self, client, uri):
        for record in self.resources(client):
            if record["uri"] == uri:
                return {
                    "uri": uri,
                    "mimeType": "text/markdown",
                    "text": self.get(client, record["name"])["files"]["SKILL.md"],
                }
        raise Fault(404, "unknown_skill", "当前成员没有这个技能")


def install(skill, name, destination):
    """Validate again at the client boundary. The caller chooses a new directory, never a global default."""
    need(skill.get("name") == name, "技能名与请求不一致")
    files = skill["files"]
    validate_package(name, files)
    destination = Path(destination)
    # A single mkdir claims the destination. No existing folder is merged or removed.
    destination.mkdir(mode=0o700)
    try:
        for path, text in files.items():
            file = destination / path
            file.parent.mkdir(exist_ok=True)
            with file.open("x", encoding="utf-8") as output:
                output.write(text)
    except Exception:
        shutil.rmtree(destination)
        raise
    return {"name": name, "destination": str(destination), "files": sorted(files)}
