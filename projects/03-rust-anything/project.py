"""Project migration: generate a native bridge, compare observables and switch one unit at a time."""
from contextlib import redirect_stdout, redirect_stderr
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

from bridge.bindings import adapted, native, outcome
from typed import generate
from workload import experiment

TEMPLATE = Path(__file__).parent / "bridge"
EXT = ".dylib" if sys.platform == "darwin" else ".dll" if sys.platform == "win32" else ".so"
LIBRARY = ("ferry_bridge" if sys.platform == "win32" else "libferry_bridge") + EXT
COMMANDS = ("bridge", "build", "record", "check", "drift", "gate", "bench", "fuzz",
            "shadow", "enable", "disable", "status", "report", "log", "profile", "worth-it")


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as writer:
        writer.write(data)
        temp = Path(writer.name)
    try:
        if path.exists():
            shutil.copymode(path, temp)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def save(path, data):
    atomic(path, (json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode())


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def observe(functions, case):
    stdout, stderr = io.StringIO(), io.StringIO()
    with redirect_stdout(stdout), redirect_stderr(stderr):
        result = outcome(functions[case["function"]], case.get("args", []), case.get("kwargs", {}))
    return {**result, "stdout": stdout.getvalue(), "stderr": stderr.getvalue()}


def variants(value):
    if type(value) is bool:
        return [not value]
    if type(value) is int:
        return [-1, 0, value + 1]
    if type(value) is float:
        return [-1.5, 0.0, value * 1.1]
    if type(value) is str:
        return ["", "   ", "ß_纸🎏", value + "\n"]
    if type(value) is list:
        return [[], value[:1], value[::-1], value * 2]
    if type(value) is dict:
        return [{}, {**value, "_test": 0}]
    return []


def mutate(cases):
    seen = {json.dumps(case, sort_keys=True) for case in cases}
    for case in cases:
        for key in ("args", "kwargs"):
            field = case.get(key, [])
            for idx in range(len(field)) if isinstance(field, list) else field:
                for value in variants(field[idx]):
                    copy = field.copy()
                    copy[idx] = value
                    probe = {**case, key: copy}
                    token = json.dumps(probe, sort_keys=True)
                    if token not in seen:
                        seen.add(token)
                        yield probe


def same(a, b):
    # Be strict about JSON types (a boolean is not the number 1).
    return json.dumps(a, sort_keys=True, allow_nan=False) == json.dumps(b, sort_keys=True, allow_nan=False)


class Unit:
    def __init__(self, root, config):
        self.root, self.config, self.name = root, config, config["name"]
        self.names = config["functions"]
        if not self.names or not isinstance(self.names, list):
            raise ValueError("functions 需要非空函数列表")
        self.source = (root / config["source"]).resolve()
        if not self.source.is_relative_to(root) or self.source.suffix != ".py":
            raise ValueError("source 必须为项目中的 Python 文件")
        self.crate = root / "rust" / self.name
        self.runtime = self.crate / "runtime"
        self.data = root / ".ferry" / self.name
        self.data.mkdir(parents=True, exist_ok=True)
        self.recording = self.data / "baseline.json"
        relative = os.path.relpath(self.crate / "bindings.py", self.source.parent)
        self.footer = (f"\n\n# >>> ferry {self.name}\nfrom pathlib import Path as _ferry_path\n"
                       "from runpy import run_path as _ferry_load\n"
                       f'_ferry_load(str(_ferry_path(__file__).resolve().parent / {relative!r}))["install"](globals())\n'
                       f"del _ferry_path, _ferry_load\n# <<< ferry {self.name}\n").encode()

    def original(self):
        content = self.source.read_bytes()
        if b"# >>> ferry " in content and self.footer not in content:
            raise ValueError("源文件已有其他绑定或绑定被编辑，请先检查")
        return content.replace(self.footer, b"", 1)

    def legacy(self):
        scope = {"__file__":str(self.source), "__name__":"_ferry_legacy"}
        sys.path.insert(0, str(self.source.parent))
        try:
            exec(compile(self.original(), str(self.source), "exec"), scope)
        finally:
            sys.path.pop(0)
        return {key:scope[key] for key in self.names}

    def examples(self):
        raw = (self.root / self.config["cases"]).read_text(encoding="utf-8")
        rows = [json.loads(line) for line in raw.splitlines() if line.strip()]
        if {case.get("function") for case in rows} != set(self.names):
            raise ValueError("每个声明的函数都需要至少一条样例，不能包含额外函数")
        return rows

    def generate(self):
        if self.crate.exists():
            raise ValueError("目标 crate 已存在，请修改 src/port.rs，原文件已保留")
        port = generate(self.source, self.names)
        self.crate.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self.crate.parent) as parent:
            stage = Path(parent) / "crate"
            (stage / "src").mkdir(parents=True)
            for file in ("Cargo.toml", "Cargo.lock", "bindings.py", "src/lib.rs"):
                shutil.copyfile(TEMPLATE / file, stage / file)
            target = stage / "src/port.rs"
            target.write_text(port, encoding="utf-8")
            subprocess.run(["rustfmt", "--edition", "2021", target], check=True)
            stage.rename(self.crate)
        return {"crate": str(self.crate.relative_to(self.root)), "functions":self.names}

    def build(self):
        # Keep templates and enabled libraries separate from Cargo's mutable build output.
        target = self.data / "target"
        subprocess.run(["cargo", "build", "--release", "--locked", "--quiet", "--target-dir", target],
                       cwd=self.crate, check=True)
        return target / "release" / LIBRARY

    def record(self):
        rows = self.examples()
        original = self.legacy()
        observed = [observe(original, row) for row in rows]
        save(self.recording, {"source":self.config["source"], "cases":rows,"observed":observed})
        return {"recorded":len(rows), "exceptions":sum("error" in r for r in observed)}

    def diff(self, mode):
        gold = load(self.recording)
        cases = self.examples()
        if gold["source"] != self.config["source"] or not same(gold["cases"], cases):
            raise ValueError("录制输入已变更，请复核后重新 record")
        old = self.legacy()
        expected = gold["observed"]
        source = [observe(old, c) for c in cases]
        drift = [c for c, a, b in zip(cases, expected, source, strict=True) if not same(a, b)]
        if mode == "drift":
            return {"drift":drift, "passed":not drift}
        library = self.build()
        # A unique, immutable filename also prevents dlopen from reusing another unit's symbols.
        with tempfile.TemporaryDirectory(dir=self.data) as folder:
            invoke = native(shutil.copyfile(library, Path(folder) / LIBRARY))
            new = {key:adapted(old[key], invoke) for key in self.names}
            probes = list(mutate(cases)) if mode in ("gate", "fuzz", "enable", "shadow") else []
            answers = expected + [observe(old, probe) for probe in probes]
            diffs = []
            for case, answer in zip(cases + probes, answers, strict=True):
                actual = observe(new, case)
                if not same(actual, answer):
                    diffs.append({"case":case, "expected":answer, "actual":actual})
            report = {"recorded":len(cases), "probes":len(probes), "drift":drift, "differences":diffs,
                      "passed":not diffs and not drift}
            if mode == "bench" and report["passed"]:
                for label, impl in [("python", old),("rust_with_binding", new)]:
                    timings = []
                    for _ in range(9):
                        start = time.perf_counter_ns()
                        for c in cases:
                            outcome(impl[c["function"]], c.get("args", []), c.get("kwargs", {}))
                        timings.append((time.perf_counter_ns()-start)/len(cases)/1000)
                    report[label + "_median_us"] = round(statistics.median(timings), 3)
                good = next((c for c,v in zip(cases,expected) if "ok" in v and not c.get("kwargs")), None)
                if good:
                    original = old[good["function"]]
                    port = new[good["function"]]
                    samples = []
                    for size in (1,4,16,64):
                        rows=[good.get("args",[])]*size
                        timing={}
                        functions = {
                            "python":lambda:[original(*args) for args in rows],
                            "single":lambda:[port(*args) for args in rows],
                            "batch":lambda:port.batch(rows)
                        }
                        reference=functions["python"]()
                        for key,call in functions.items():
                            if not same(call(),reference):
                                raise ValueError("批量输出与原实现不一致")
                            rounds=[]
                            for _ in range(9):
                                start=time.perf_counter_ns()
                                call()
                                rounds.append((time.perf_counter_ns()-start)/size/1000)
                            timing[key+"_us"]=round(statistics.median(rounds),3)
                        samples.append({"size":size,**timing})
                    report["batch"]={"function":good["function"],"per_item":samples}
        save(self.data / "last.json", report)
        if mode in ("enable","shadow") and report["passed"]:
            self.switch(mode, library)
            report["mode"] = mode
        return report

    def switch(self, mode, library):
        self.runtime.mkdir(exist_ok=True)
        name = f"port-{time.time_ns()}{EXT}"
        shutil.copyfile(library, self.runtime / name)
        save(self.runtime / "active.json", {"mode":mode,"functions":self.names,"library":name})
        atomic(self.source, self.original() + self.footer)

    def status(self):
        active = self.footer in self.source.read_bytes()
        state = load(self.runtime / "active.json")["mode"] if active else "python"
        return {"mode":state, "crate":self.crate.is_dir(),"recorded":self.recording.exists()}

    def execute(self, action):
        if action == "bridge":
            return self.generate()
        if action == "build":
            return {"library":str(self.build().relative_to(self.root))}
        if action == "record":
            return self.record()
        if action == "disable":
            if self.footer in self.source.read_bytes():
                atomic(self.source, self.original())
            return self.status()
        if action == "status":
            return self.status()
        if action == "report":
            result=self.status()
            if (self.data/"last.json").exists():
                result["last_check"]=load(self.data / "last.json")
            if (self.data/"workload.json").exists():
                result["workload"]=load(self.data/"workload.json")
                result["report"]=str((self.data/"REPORT.md").relative_to(self.root))
            return result
        if action == "log":
            path = self.data / "audit.jsonl"
            return {"events":[json.loads(row) for row in path.read_text().splitlines()] if path.exists() else []}
        return self.diff(action)


def process_project(action, config, units, only, workload=None):
    if action not in COMMANDS:
        raise ValueError("未知操作")
    names = [m["name"] for m in units]
    if not names or len(names) != len(set(names)) or not all(re.fullmatch(r"[a-zA-Z0-9_-]+", n) for n in names):
        raise ValueError("单元名只能包含英文字母、数字、短横线和下划线，不得重复")
    if only and only not in names:
        raise ValueError("不存在的单元 " + only)
    if not only and len(names) > 1 and action in ("enable", "shadow"):
        raise ValueError("请用 --only 指定本次切换的一个单元")
    failed = False
    for spec in units:
        if only and spec["name"] != only:
            continue
        unit = Unit(config.resolve().parent, spec)
        try:
            if action in ("profile","worth-it"):
                all_units=[Unit(unit.root,entry) for entry in units]
                reply=experiment(unit,all_units,workload,action=="worth-it")
            else:
                reply = unit.execute(action)
        except (KeyError, TypeError, ValueError, SyntaxError, subprocess.SubprocessError, OSError) as error:
            reply = {"passed":False, "error":str(error)}
        if not reply.get("passed", True):
            failed = True
        if action not in ("status", "report", "log"):
            stamp = datetime.now(timezone.utc).isoformat()
            with (unit.data / "audit.jsonl").open("a", encoding="utf-8") as log:
                log.write(json.dumps({"at":stamp,"action":action,"passed":reply.get("passed",True)}) + "\n")
        print(json.dumps({"unit":unit.name, **reply}, ensure_ascii=False))
    return int(failed)
