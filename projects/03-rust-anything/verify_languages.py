"""Exercise real language runtimes as well as the generated executable and its shared-library binding."""

from itertools import product
from pathlib import Path
import argparse
import json
import shutil
import tempfile
import tomllib

from ferry import execute, signature
from integer_abi import bind, load
from translate import Compiler, lookup

ROOT = Path(__file__).resolve().parent / "examples/languages"
MODULES = tomllib.loads((ROOT / "ports.toml").read_text())["modules"]


def compare(module, work):
    original = lookup(ROOT / module["source"], module["function"])
    source = Compiler(original).emit()
    if source != (ROOT / module["rust"]).read_text():
        raise ValueError("示例与生成器版本不一致")
    inputs = signature(module)
    inputs["cases"] = module["cases"] + [
        list(pair) for pair in product((-13, -1, 0, 1, 2, 11, 850), repeat=2)
    ]
    legacy = execute(ROOT, module, inputs, replay=False)
    executable = execute(ROOT, module, inputs, replay=True)
    folder = work / module["name"]
    bind(original, source, folder)
    live = load(folder)
    for args, old, new in zip(inputs["cases"], legacy, executable, strict=True):
        dynamic = live(*args)
        if old != new or old != dynamic:
            raise ValueError(f"{module['name']} {args} 原值 {old}，Rust {new}，动态库 {dynamic}")
    return len(legacy)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("languages", nargs="*", help="只测列出的语言，默认要求全部七种")
    args = cli.parse_args()
    unknown = set(args.languages) - {m["name"] for m in MODULES}
    if unknown:
        cli.error("未知语言 " + ", ".join(sorted(unknown)))
    with tempfile.TemporaryDirectory(prefix="ferry polyglot ") as temp:
        for module in MODULES:
            if not args.languages or module["name"] in args.languages:
                count = compare(module, Path(temp))
                name = module["name"]
                tool = {
                    "csharp": "dotnet" if shutil.which("dotnet") else "pwsh Add-Type",
                    "powershell": "pwsh",
                    "swift": "swiftc",
                    "java": "javac + java",
                    "kotlin": "kotlinc + java",
                }.get(name, name)
                print(
                    json.dumps(
                        {"name": name, "tool": tool, "matched": count, "paths": ["source", "rust", "cdylib"]}
                    ),
                    flush=True,
                )
