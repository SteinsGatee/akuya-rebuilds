#!/usr/bin/env python3
"""Ferry: take an observable baseline, port a unit and replay it."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import tomllib

from languages import EXTENSIONS, run_source
from integer_abi import bind
from project import COMMANDS, process_project
from translate import Compiler, LANGS, NAME, functions, lookup, number


def run(command, cwd, stdin="", timeout=10, checked=False):
    if not isinstance(command, list) or not command or not all(isinstance(x, str) for x in command):
        raise ValueError("命令应为非空字符串数组")
    process = subprocess.run(command, cwd=cwd, input=stdin, capture_output=True, text=True, timeout=timeout)
    if checked and process.returncode:
        raise ValueError(f"{command[0]} 退出 {process.returncode}\n{process.stderr.strip()}")
    return {"exit": process.returncode, "stdout": process.stdout, "stderr": process.stderr}


def calls(name, cases, suffix=""):
    return [f"{name}(" + ", ".join(str(n) + suffix for n in row) + ")" for row in cases]


def original(source, f, cases, work):
    """Build a language-specific harness from validated integer tuples."""
    if f.lang in EXTENSIONS.values():
        return run_source(source,f,cases,work,run)
    command = calls(f.name, cases)
    if f.lang == "python":
        harness = work / "original.py"
        harness.write_text(
            "import runpy, sys\nsys.path.insert(0, " + repr(str(source.parent)) + ")\n" +
            f"call = runpy.run_path({str(source)!r})[{f.name!r}]\n" +
            f"for case in {cases!r}: print(call(*case))\n", encoding="utf-8")
        return [sys.executable, str(harness)]
    if f.lang in ("js", "ts"):
        if any(abs(n) > 2**53-1 for row in cases for n in row):
            raise ValueError("JS 与 TS 输入超出安全整数区间")
        harness = work / ("original" + source.suffix)
        harness.write_text(source.read_text(encoding="utf-8") + "\n;\n" +
                           "\n".join(f"console.log({call});" for call in command) + "\n", encoding="utf-8")
        return ["node", str(harness)]
    binary = work / "original"
    if f.lang == "go":
        # Keep original imports before our separate main() by compiling two files together.
        module, harness = work / "module.go", work / "original.go"
        content, matched = re.subn(r"(?m)^package\s+\w+", "package main", source.read_text(encoding="utf-8"), count=1)
        if not matched:
            raise ValueError("Go 源文件需要 package 声明")
        module.write_text(content, encoding="utf-8")
        harness.write_text('package main\nimport "fmt"\nfunc main() {\n' +
                           "\n".join("fmt.Println(" + call + ")" for call in command) + "\n}\n", encoding="utf-8")
        run(["go", "build", "-o", str(binary), str(module), str(harness)], work, timeout=120, checked=True)
    else:
        harness = work / "original.c"
        harness.write_text('#include <stdio.h>\n#include ' + json.dumps(str(source), ensure_ascii=False) +
                           '\nint main(void) {\n' +
                           "\n".join(f'printf("%lld\\n", (long long){call});' for call in command) +
                           '\nreturn 0;\n}\n', encoding="utf-8")
        run(["cc", "-std=c11", "-ftrapv", str(harness), "-o", str(binary)], work, timeout=60, checked=True)
    return [str(binary)]


def candidate(rust, function, cases, work):
    harness = work / "candidate.rs"
    binary = work / "candidate"
    harness.write_text(rust.read_text(encoding="utf-8") + "\nfn main() {\n" +
                       "\n".join(f'    println!("{{}}", {call});' for call in calls(function, cases, "_i64")) +
                       "\n}\n", encoding="utf-8")
    run(["rustc", "--edition=2021", "-C", "overflow-checks=on", str(harness), "-o", str(binary)],
        work, timeout=90, checked=True)
    return [str(binary)]


def signature(module):
    if "function" in module:
        name = module["function"]
        if not isinstance(name, str) or not re.fullmatch(rf"{NAME}(?:-{NAME})*", name):
            raise ValueError("函数名应为普通标识符")
        cases = module["cases"]
        if not isinstance(cases, list) or not cases or any(not isinstance(row, list) for row in cases):
            raise ValueError("cases 需要非空的参数列表")
        for row in cases:
            for n in row:
                number(n)
        return {"source": module["source"], "function": name, "cases": cases}
    cases = module["scenarios"]
    if not isinstance(cases, list) or not cases:
        raise ValueError("scenarios 不能为空")
    for case in cases:
        if not isinstance(case, dict) or not isinstance(case.get("args", []), list) or not isinstance(case.get("stdin", ""), str):
            raise ValueError("场景需要 args 数组和 stdin 字符串")
    return {"command": module["command"], "scenarios": cases}


def execute(root, module, inputs, replay):
    if "scenarios" in inputs:
        command = module["candidate" if replay else "command"]
        return [run(command + case.get("args", []), root, case.get("stdin", "")) for case in inputs["scenarios"]]
    fn, cases = inputs["function"], inputs["cases"]
    with tempfile.TemporaryDirectory(prefix="ferry-") as tmp:
        if replay:
            cmd = candidate(root / module["rust"], fn.replace("-","_"), cases, Path(tmp))
        else:
            path = root / module["source"]
            f = lookup(path, fn)
            if any(len(row) != len(f.args) for row in cases):
                raise ValueError(f"{fn} 需要 {len(f.args)} 个参数")
            cmd = original(path, f, cases, Path(tmp))
        lines = run(cmd, root, timeout=90, checked=True)["stdout"].splitlines()
        if len(lines) != len(cases) or any(not re.fullmatch(r"-?\d+", line) for line in lines):
            raise ValueError("函数输出必须是每组用例一个整数，请移除调试输出，或改用命令回放")
        values = [int(line) for line in lines]
        for n in values:
            number(n)
        if not replay and f.lang in ("js", "ts") and any(abs(n) > 2**53-1 for n in values):
            raise ValueError("JS 与 TS 结果超出安全整数区间")
        return values


def store(path, data):
    file = path.with_suffix(".tmp")
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    file.replace(path)


def process(action, config, only):
    root = config.resolve().parent
    manifest = tomllib.loads(config.read_text(encoding="utf-8"))
    if "contracts" in manifest:
        from contracts import process_contracts
        return process_contracts(action,config,manifest["contracts"],only)
    if "units" in manifest:
        return process_project(action, config, manifest["units"], only, manifest.get("workload"))
    if action not in ("record", "check", "status"):
        raise ValueError("此操作需要 [[units]] 类型的项目配置")
    modules = manifest["modules"]
    names = [m["name"] for m in modules]
    if not names or len(names) != len(set(names)) or not all(re.fullmatch(r"[\w-]+", n) for n in names):
        raise ValueError("请为每个模块提供唯一的名称，只用字母、数字、下划线和短横线")
    if only and only not in names:
        raise ValueError("找不到模块 " + only)
    folder = root / ".ferry"
    folder.mkdir(exist_ok=True)
    failed = False
    for module in modules:
        name = module["name"]
        if only and name != only:
            continue
        baseline = folder / (name + ".baseline.json")
        report = folder / (name + ".result.json")
        if action == "status":
            print(name, json.loads(report.read_text(encoding="utf-8"))["state"] if report.exists() else "未录制")
            continue
        try:
            inputs = signature(module)
            if action == "record":
                values = execute(root, module, inputs, replay=False)
                store(baseline, {"inputs": inputs, "expected": values})
                result = {"state": "已录制", "count": len(values)}
            else:
                if not baseline.is_file():
                    raise ValueError("先用 record 录制旧版本")
                saved = json.loads(baseline.read_text(encoding="utf-8"))
                if inputs != saved["inputs"]:
                    raise ValueError("来源、函数或用例已改变，请先重新录制")
                values = execute(root, module, inputs, replay=True)
                cases = inputs.get("cases", inputs.get("scenarios"))
                diffs = [{"input": args, "expected": a, "actual": b}
                         for args, a, b in zip(cases, saved["expected"], values, strict=True) if a != b]
                result = {"state": "有差异" if diffs else "通过", "count": len(values), "differences": diffs}
                if diffs:
                    failed = True
                    for diff in diffs:
                        print(name, json.dumps(diff, ensure_ascii=False))
        except (ValueError, OSError, KeyError, SyntaxError, subprocess.TimeoutExpired, TypeError) as error:
            failed = True
            result = {"state": "执行失败", "message": str(error)}
        store(report, result)
        print(name, result["state"], result.get("message", f"{result.get('count')} 个样本"))
    return int(failed)


def scan(root):
    skip = {".git", ".ferry", "node_modules", "target", "vendor", ".venv", "__pycache__"}
    if not root.is_dir():
        raise ValueError("scan 需要有效的目录")
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(set(dirs) - skip)
        for file in sorted(files):
            path = Path(folder) / file
            if path.suffix not in LANGS or path.is_symlink():
                continue
            try:
                items = list(functions(path))
                names = [item.name for item in items]
                for f in items:
                    try:
                        if names.count(f.name) != 1:
                            raise ValueError("同名函数无法单独定位")
                        Compiler(f).emit()
                        state = "可生成"
                    except ValueError as e:
                        state = "需手工 · " + str(e)
                    print(f"{path.relative_to(root)} · {f.name}({', '.join(f.args)}) · {state}")
            except (SyntaxError, ValueError, OSError) as e:
                print(path, "读取失败", e)


def main():
    cli = argparse.ArgumentParser(description="逐模块生成 Rust、录制旧行为并回放")
    sub = cli.add_subparsers(required=True, dest="action")
    sub.add_parser("scan").add_argument("root", type=Path, default=Path("."), nargs="?")
    for action in ("port","bind"):
        port = sub.add_parser(action)
        port.add_argument("source", type=Path)
        port.add_argument("function")
        port.add_argument("output", type=Path)
    for name in COMMANDS:
        gate = sub.add_parser(name)
        gate.add_argument("config", type=Path)
        gate.add_argument("--only", metavar="MODULE")
    args = cli.parse_args()
    if args.action == "scan":
        scan(args.root)
    elif args.action == "bind":
        fn = lookup(args.source,args.function)
        print(json.dumps(bind(fn,Compiler(fn).emit(),args.output),ensure_ascii=False))
    elif args.action == "port":
        code = Compiler(lookup(args.source, args.function)).emit()
        with args.output.open("x", encoding="utf-8") as output:
            output.write(code)
        print(args.output)
    else:
        return process(args.action, args.config, args.only)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, SyntaxError, KeyError, OSError, TypeError, subprocess.SubprocessError) as e:
        print(e, file=sys.stderr)
        sys.exit(2)
