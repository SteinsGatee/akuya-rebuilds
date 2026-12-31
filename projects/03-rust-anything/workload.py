"""Profile a real Python entrypoint, then compare cold, end-to-end runs on separate copies."""

from collections import defaultdict
import json
import math
from pathlib import Path
import runpy
import shutil
import statistics
import subprocess
import sys
import tempfile
import time


def instrument(request):
    script = Path(request["script"]).resolve()
    project = Path.cwd()
    target = str(Path(request["source"]).resolve())
    selected = set(request["functions"])
    counters = defaultdict(lambda: [0, 0, 0])
    stack, depth, inside = [], 0, 0
    prefix = str(project) + "/"

    def meter(frame, event, arg):
        nonlocal depth, inside
        if event not in ("call", "return"):
            return
        code = frame.f_code
        if not code.co_filename.startswith(prefix):
            return
        is_target = code.co_filename == target and code.co_name in selected
        stamp = time.perf_counter_ns()
        if event == "call":
            stack.append([stamp, 0])
            if is_target:
                depth += 1
        elif stack:
            start, children = stack.pop()
            total = stamp - start
            if stack:
                stack[-1][1] += total
            key = (code.co_filename[len(prefix) :], code.co_name, code.co_firstlineno)
            row = counters[key]
            row[0] += 1
            row[1] += max(0, total - children)
            row[2] += total
            if is_target:
                depth -= 1
                if depth == 0:
                    inside += total

    sys.path.insert(0, str(script.parent))
    sys.argv = [str(script), *request["args"]]
    start = time.perf_counter_ns()
    sys.setprofile(meter)
    try:
        runpy.run_path(str(script), run_name="__main__")
    except SystemExit as exit_code:
        if exit_code.code not in (None, 0):
            raise
    finally:
        sys.setprofile(None)
    elapsed = time.perf_counter_ns() - start
    hotspots = [
        {
            "file": file,
            "function": fn,
            "line": line,
            "calls": calls,
            "self_ms": round(own / 1e6, 4),
            "total_ms": round(total / 1e6, 4),
        }
        for (file, fn, line), (calls, own, total) in counters.items()
        if fn != "<module>"
    ]
    hotspots.sort(key=lambda row: row["self_ms"], reverse=True)
    Path(request["result"]).write_text(
        json.dumps(
            {
                "profile_ms": elapsed / 1e6,
                "selected_ms": inside / 1e6,
                "hotspots": hotspots[:12],
                "selected_calls": sum(
                    r["calls"]
                    for r in hotspots
                    if r["function"] in selected and str(project / r["file"]) == target
                ),
            }
        ),
        encoding="utf-8",
    )


def budget(fraction, baseline, native, settings):
    if not 0 <= fraction <= 1 or not baseline > 0 or not native > 0:
        raise ValueError("无效测量结果")
    daily, rate, cost = (settings.get(k, 0) for k in ("runs_per_day", "worker_hour_cost", "port_cost"))
    if not all(type(x) in (int, float) and math.isfinite(x) and x >= 0 for x in (daily, rate, cost)):
        raise ValueError("业务量和成本需要非负数")
    max_seconds = baseline * fraction * daily / 1000
    one_run = (baseline - native) * rate / 3_600_000
    return {
        "upper_speedup": round(1 / (1 - fraction), 4) if fraction < 1 else None,
        "observed_speedup": round(baseline / native, 4),
        "ideal_seconds_saved_per_day": round(max_seconds, 4),
        "ideal_saving_per_day": round(max_seconds / 3600 * rate, 6),
        "measured_saving_per_day": round(one_run * daily, 6),
        "break_even_runs": math.ceil(cost / one_run) if one_run > 0 and cost else None,
    }


def measure(command, directory):
    start = time.perf_counter_ns()
    run = subprocess.run(command, cwd=directory, input=b"", capture_output=True, timeout=120)
    elapsed = (time.perf_counter_ns() - start) / 1e6
    if run.returncode:
        raise ValueError(f"工作负载退出码 {run.returncode} · {run.stderr.decode(errors='replace')[-400:]}")
    return elapsed, (run.stdout, run.stderr)


def report(name, result):
    report = [
        "# " + name + " · 迁移评估",
        "",
        f"入口 `{result['script']}`，选中函数调用 {result['selected_calls']} 次。"
        f"去掉嵌套重复时间后，占采样区间 {result['share'] * 100:.2f}%。",
        "",
        "| 文件 | 函数 | 次数 | 自身 ms | 含子调用 ms |",
        "| --- | --- | ---: | ---: | ---: |",
    ]
    for item in result["hotspots"]:
        report.append(
            f"| `{item['file']}:{item['line']}` | `{item['function']}` | {item['calls']} | {item['self_ms']} | {item['total_ms']} |"
        )
    if "python_ms" in result:
        report += [
            "",
            "## 成本和时间",
            "",
            result["decision"],
            "",
            f"全程中位数为 Python {result['python_ms']:.2f} ms，Rust 含绑定 {result['native_ms']:.2f} ms。",
            f"实测倍率 {result['observed_speedup']}×。只消除这部分耗时的模型上限为 "
            + (str(result["upper_speedup"]) + "×。" if result["upper_speedup"] else "无有限值。"),
            "",
            f"按每天 {result['runs_per_day']} 次、每机器小时 {result['worker_hour_cost']} 个成本单位、迁移一次 {result['port_cost']} 个单位估算，"
            f"理想情况下每日最多省 {result['ideal_seconds_saved_per_day']} 秒，折合 {result['ideal_saving_per_day']} 个单位。"
            f"按实测中位数推算每日可省 {result['measured_saving_per_day']} 个单位，负值表示额外开销。",
            f"预计需要 {result['break_even_runs']} 次运行才能收回投入。"
            if result["break_even_runs"] is not None
            else "当前结果没有可计算的正向回本次数。",
            "",
            "占比来自有采集开销的单线程测量。完整命令另行交错执行五轮，计入进程启动、导入、JSON 和动态库开销。",
        ]
    return "\n".join(report) + "\n"


def experiment(unit, all_units, settings, judge):
    if not settings or not isinstance(settings.get("script"), str):
        raise ValueError("请在 [workload] 设置 script 和可选的 args 列表")
    script = (unit.root / settings["script"]).resolve()
    if not script.is_relative_to(unit.root) or not script.is_file() or script.suffix != ".py":
        raise ValueError("工作负载必须是项目中的 Python 入口文件")
    script = str(script.relative_to(unit.root))
    args = settings.get("args", [])
    if not isinstance(args, list) or not all(isinstance(x, str) for x in args):
        raise ValueError("workload.args 需要字符串数组")
    if judge:
        gate = unit.diff("gate")
        if not gate["passed"]:
            raise ValueError("候选实现没有通过 gate，请先核对差异")
        library = unit.build()
    with tempfile.TemporaryDirectory(prefix="ferry estimate ") as tmp:
        work = Path(tmp).resolve()
        baseline = work / "python"
        shutil.copytree(
            unit.root,
            baseline,
            symlinks=True,
            ignore=shutil.ignore_patterns(".ferry", "__pycache__", ".git", "target", ".venv", "node_modules"),
        )
        # Strip only our exact wiring from the copies. Never change the user's live mode.
        for other in all_units:
            path = baseline / other.source.relative_to(unit.root)
            path.write_bytes(other.original())
        request = {
            "script": script,
            "source": unit.config["source"],
            "functions": unit.names,
            "args": args,
            "result": str(work / "trace.json"),
        }
        measure([sys.executable, str(Path(__file__).resolve()), json.dumps(request)], baseline)
        profile = json.loads((work / "trace.json").read_text())
        fraction = min(1, profile["selected_ms"] / profile["profile_ms"])
        result = {**profile, "script": script, "share": fraction}
        if judge:
            candidate = work / "native"
            shutil.copytree(baseline, candidate, symlinks=True)
            installed = type(unit)(candidate, unit.config)
            installed.switch("enable", library)
            execution = [sys.executable, script, *args]
            timings = {"python": [], "native": []}
            evidence = None
            for turn in range(5):
                pair = [("python", baseline), ("native", candidate)]
                for key, directory in pair if turn % 2 == 0 else pair[::-1]:
                    elapsed, output = measure(execution, directory)
                    if evidence is None:
                        evidence = output
                    elif output != evidence:
                        raise ValueError("完整工作负载的标准输出或错误流不一致，不能据此推荐切换")
                    timings[key].append(elapsed)
            py, rust = timings["python"], timings["native"]
            old, new = statistics.median(py), statistics.median(rust)
            if not profile["selected_calls"]:
                raise ValueError("入口没有调用所选函数，不能据此判断是否迁移")
            if max(rust) < min(py):
                verdict = "五轮中 Rust 的最慢一次仍比 Python 的最快一次更快，可继续评估投入。"
            elif max(py) < min(rust):
                verdict = "五轮都显示保留 Python 更快，不建议按当前粒度切换。"
            else:
                verdict = "两组耗时区间有重叠，请换用更长的实际负载再作决定。"
            result.update(
                {
                    "python_ms": old,
                    "native_ms": new,
                    "timings_ms": timings,
                    "runs_per_day": settings.get("runs_per_day", 0),
                    "worker_hour_cost": settings.get("worker_hour_cost", 0),
                    "port_cost": settings.get("port_cost", 0),
                    "decision": verdict,
                    **budget(fraction, old, new, settings),
                }
            )
    (unit.data / "workload.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (unit.data / "REPORT.md").write_text(report(unit.name, result), encoding="utf-8")
    return result


if __name__ == "__main__":
    instrument(json.loads(sys.argv[1]))
