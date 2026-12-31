"""Client-only local runner. No subprocess launch is exposed over HTTP or MCP."""

from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import tomllib
from uuid import uuid4

from catalog import local_file, valid_id
from protocols import Fault, dumps, need
from schema import check_schema, validate


def local_tools(path):
    registry = Path(path).resolve()
    declared = tomllib.loads(registry.read_text(encoding="utf-8"))["commands"]
    commands = {}
    for name, spec in declared.items():
        need(
            valid_id(name) and set(spec) <= {"program", "description", "fields", "required"},
            "本机登记只接受程序、描述和输入字段",
        )
        binary = local_file(registry.parent, spec["program"])
        if binary.suffix == ".py":
            argv = [sys.executable, "-I", str(binary)]
        else:
            need(os.access(binary, os.X_OK), "本机 CLI 文件不可执行")
            argv = [str(binary)]
        schema = {
            "type": "object",
            "properties": spec.get("fields", {}),
            "required": spec.get("required", []),
            "additionalProperties": False,
        }
        check_schema(schema, name)
        commands[name] = {"name": name, "description": spec["description"], "schema": schema, "argv": argv}
    return commands


class Runner:
    def __init__(self, registry, grants):
        self.path = Path(registry).resolve()
        self.commands = local_tools(self.path)
        self.member = grants["member"]
        self.team = grants.get("team")
        self.allowed = set(grants["local_ids"]).intersection(self.commands)
        self.log = self.path.parent / "local-runs.sqlite"
        with closing(sqlite3.connect(self.log)) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS runs (
                trace TEXT PRIMARY KEY, stamp TEXT, member TEXT, team TEXT, tool TEXT,
                state TEXT, exit_code INTEGER, elapsed_ms INTEGER)""")

    def list(self):
        return [
            {k: v for k, v in self.commands[name].items() if k != "argv"} for name in sorted(self.allowed)
        ]

    def history(self):
        with closing(sqlite3.connect(self.log)) as db:
            db.row_factory = sqlite3.Row
            return [
                dict(row)
                for row in db.execute(
                    """SELECT * FROM runs WHERE member=? AND team IS ?
                                      ORDER BY rowid DESC LIMIT 50""",
                    (self.member, self.team),
                )
            ]

    def run(self, name, arguments):
        trace = uuid4().hex
        start = time.monotonic()
        stamp = datetime.now(timezone.utc).isoformat()
        state, code = "failed", None
        try:
            if name not in self.allowed:
                raise Fault(404, "not_granted", "当前成员未获准使用这个本机工具")
            spec = self.commands[name]
            validate(spec["schema"], arguments)
            # Only the trusted local registry supplies argv. The JSON object is never a flag or shell string.
            task = subprocess.run(
                spec["argv"],
                cwd=self.path.parent,
                input=dumps(arguments).encode(),
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=15,
                env={"LANG": "C.UTF-8", "PATH": os.defpath},
            )
            code = task.returncode
            if code:
                raise Fault(422, "cli_exit", f"本机工具退出码 {code}")
            try:
                answer = json.loads(task.stdout)
                dumps(answer)
            except (ValueError, RecursionError):
                raise Fault(422, "cli_json", "本机工具未返回有效 JSON") from None
            state = "ok"
            return {"trace": trace, "tool": name, "data": answer}
        except Fault as error:
            state = error.error["code"]
            error.error["trace"] = trace
            raise
        except subprocess.TimeoutExpired:
            state = "cli_timeout"
            raise Fault(504, state, "本机工具运行超过 15 秒", trace) from None
        finally:
            elapsed = round(1000 * (time.monotonic() - start))
            with closing(sqlite3.connect(self.log)) as db, db:
                db.execute(
                    "INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)",
                    (
                        trace,
                        stamp,
                        self.member,
                        self.team,
                        name if name in self.commands else "(unknown)",
                        state,
                        code,
                        elapsed,
                    ),
                )
