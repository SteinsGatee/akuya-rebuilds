"""Replay typed JSONL contracts against handwritten Rust functions through Ferry's existing ABI."""

from collections import Counter
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from bridge.bindings import native
from project import LIBRARY, TEMPLATE, load, save


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(",", ":"))


def lines(command, root, stdin=""):
    if not isinstance(command, list) or not command or not all(isinstance(w, str) for w in command):
        raise ValueError("请用非空数组提供命令与参数")
    child = subprocess.run(command, cwd=root, input=stdin, text=True, capture_output=True, timeout=180)
    if child.returncode:
        raise ValueError(f"{command[0]} 退出码 {child.returncode} · {child.stderr[-500:]}")
    return [json.loads(line) for line in child.stdout.splitlines()]


def inputs(spec, root, field):
    rows = lines(spec[field], root)
    if not rows or any(
        not isinstance(r, dict) or set(r) != {"function", "args"} or not isinstance(r["args"], list)
        for r in rows
    ):
        raise ValueError("样例每行应只包含 function 和 args 数组")
    if set(spec["functions"]) != {r["function"] for r in rows}:
        raise ValueError("每个声明的函数都必须出现在这一组输入中")
    if len({encode(r) for r in rows}) != len(rows):
        raise ValueError("样例中有重复输入")
    return rows


def record(spec, root, cases):
    stream = "".join(encode({"i": i, **case}) + "\n" for i, case in enumerate(cases))
    replies = lines(spec["reference"], root, stream)
    if len(replies) != len(cases):
        raise ValueError(f"原函数返回了 {len(replies)} 行，预期 {len(cases)} 行")
    values = []
    for i, row in enumerate(replies):
        if (
            not isinstance(row, dict)
            or set(row) != {"i", "value"}
            or type(row["i"]) is not int
            or row["i"] != i
        ):
            raise ValueError(f"原函数响应缺失或乱序，索引 {i}")
        encode(row["value"])
        values.append(row["value"])
    return values


def build(spec, root, state):
    port = (root / spec["candidate"]).resolve()
    if port.suffix != ".rs" or not port.is_relative_to(root):
        raise ValueError("候选必须是工程中的 Rust 源文件")
    crate = state / "crate"
    (crate / "src").mkdir(parents=True, exist_ok=True)
    for path in ["Cargo.toml", "Cargo.lock", "src/lib.rs", "src/port.rs"]:
        source = port if path == "src/port.rs" else TEMPLATE / path
        target = crate / path
        if not target.exists() or source.read_bytes() != target.read_bytes():
            shutil.copyfile(source, target)
    subprocess.run(
        ["cargo", "build", "--quiet", "--locked", "--release", "--target-dir", str(crate / "target")],
        cwd=crate,
        check=True,
        timeout=180,
    )
    return crate / "target/release" / LIBRARY


def delta(expected, actual, tolerance, where="$"):
    """Return max absolute deviation and the first mismatch within one result tree."""
    if type(expected) is not type(actual):
        return 0.0, where
    if isinstance(expected, float):
        error = abs(expected - actual)
        return error, None if error <= tolerance else where
    if isinstance(expected, dict):
        if expected.keys() != actual.keys():
            return 0.0, where
        items = ((k, expected[k], actual[k]) for k in sorted(expected))
    elif isinstance(expected, list):
        if len(expected) != len(actual):
            return 0.0, where
        items = ((i, old, new) for i, (old, new) in enumerate(zip(expected, actual, strict=True)))
    else:
        return 0.0, None if expected == actual else where
    largest, first = 0.0, None
    for key, old, new in items:
        gap, path = delta(old, new, tolerance, where + "[" + str(key) + "]")
        largest = max(largest, gap)
        first = first or path
    return largest, first


def compare(cases, answers, invoke, tolerance, recorded):
    stats = {}
    diffs = []
    maximum = 0.0
    for index, (case, expected) in enumerate(zip(cases, answers, strict=True)):
        name = case["function"]
        row = stats.setdefault(name, {"recorded": 0, "fresh": 0, "matched": 0, "failed": 0})
        source = "recorded" if index < recorded else "fresh"
        row[source] += 1
        try:
            value = invoke(name, case["args"])
            error, path = delta(expected, value, tolerance)
            maximum = max(maximum, error)
        except (RuntimeError, ValueError, ArithmeticError, TypeError, KeyError, IndexError) as exc:
            value = {"exception": type(exc).__name__, "message": str(exc)}
            path = "$"
        if path is None:
            row["matched"] += 1
        else:
            row["failed"] += 1
            diffs.append(
                {
                    "index": index,
                    "set": source,
                    "input": case,
                    "expected": expected,
                    "actual": value,
                    "at": path,
                }
            )
    return {
        "matched": len(cases) - len(diffs),
        "total": len(cases),
        "max_abs_error": maximum,
        "by_function": stats,
        "differences": diffs,
    }


def execute(action, spec, root, state):
    baseline = state / "baseline.json"
    previous = state / "last.json"
    if action == "build":
        return {"library": str(build(spec, root, state).relative_to(root))}
    if action == "status":
        return {"recorded": baseline.exists(), "checked": previous.exists()}
    if action == "report":
        return load(previous)
    if action == "record":
        cases = inputs(spec, root, "samples")
        values = record(spec, root, cases)
        save(
            baseline,
            {
                "cases": cases,
                "values": values,
                "reference": spec["reference"],
                "functions": spec["functions"],
            },
        )
        previous.unlink(missing_ok=True)
        return {"recorded": len(cases), "by_function": dict(Counter(r["function"] for r in cases))}
    if action not in ("check", "gate", "drift"):
        raise ValueError("JSONL 合约支持 record、build、check、gate、drift、report、status")
    if not baseline.exists():
        raise ValueError("请先执行 record")
    data = load(baseline)
    cases, values = data["cases"], data["values"]
    if (
        not cases
        or len(cases) != len(values)
        or data["reference"] != spec["reference"]
        or data["functions"] != spec["functions"]
    ):
        raise ValueError("基准不完整或入口已变更，请重新录制")
    tolerance = spec.get("absolute_tolerance", 0.0)
    if not isinstance(tolerance, (float, int)) or not math.isfinite(tolerance) or tolerance < 0:
        raise ValueError("浮点容差必须是非负有限数")
    count = len(cases)
    drift = []
    if action in ("gate", "drift"):
        if encode(cases) != encode(inputs(spec, root, "samples")):
            raise ValueError("基准输入已变更，请复核并重新录制")
        fresh = inputs(spec, root, "probes") if action == "gate" and "probes" in spec else []
        if {encode(c) for c in cases}.intersection(encode(c) for c in fresh):
            raise ValueError("追加输入与已录制的样例重复")
        cases.extend(fresh)
        current = record(spec, root, cases)
        drift = [
            {"index": i, "input": cases[i], "baseline": v, "current": current[i]}
            for i, v in enumerate(values)
            if encode(v) != encode(current[i])
        ]
        if action == "drift":
            return {"tested": count, "passed": not drift, "drift": drift}
        values.extend(current[count:])
    lib = build(spec, root, state)
    # dlopen may retain a library by its path. Isolate builds even when the same caller checks two edits.
    with tempfile.TemporaryDirectory(dir=state) as tmp:
        invoke = native(shutil.copyfile(lib, Path(tmp) / LIBRARY))
        result = compare(cases, values, invoke, tolerance, count)
    report = {
        "recorded": count,
        "fresh": len(cases) - count,
        "absolute_tolerance": tolerance,
        "passed": not drift and not result["differences"],
        "drift": drift,
        **result,
    }
    save(previous, report)
    return report


def process_contracts(action, config, contracts, only):
    root = config.resolve().parent
    names = [s["name"] for s in contracts]
    if not names or len(set(names)) != len(names) or any(not re.fullmatch(r"[\w-]+", name) for name in names):
        raise ValueError("需要名称唯一的合约")
    if only and only not in names:
        raise ValueError("没有指定的合约")
    ok = True
    for spec in contracts:
        name = spec["name"]
        if only and name != only:
            continue
        state = root / ".ferry" / name
        state.mkdir(parents=True, exist_ok=True)
        try:
            summary = execute(action, spec, root, state)
            for key in ("differences", "drift"):
                if key in summary:
                    detail = summary.pop(key)
                    summary[key + "_count"] = len(detail)
                    if detail:
                        summary["first_" + key] = detail[0]
        except (ValueError, OSError, TypeError, KeyError, subprocess.SubprocessError) as err:
            summary = {"passed": False, "error": str(err)}
            if action in ("gate", "check"):
                save(state / "last.json", summary)
        print(json.dumps({"contract": name, **summary}, ensure_ascii=False))
        ok = ok and summary.get("passed", True)
    return int(not ok)
