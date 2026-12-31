"""Create a small C-compatible dynamic library from any integer port."""

import ctypes
import json
from pathlib import Path
import subprocess
import sys
import tempfile


def bind(function, code, destination):
    args = ",".join(f"unsafe {{ *inputs.add({i}) }}" for i in range(len(function.args)))
    symbol = "ferry_" + function.name
    rust = (
        "#![allow(non_snake_case)]\n"
        + code
        + f"""
/// # Safety
/// inputs points to count readable i64 values, result to one writable i64.
#[no_mangle]
pub unsafe extern "C" fn {symbol}(inputs: *const i64, count: usize, result: *mut i64) -> i32 {{
    if count != {len(function.args)} || (count != 0 && inputs.is_null()) || result.is_null() {{
        return 1;
    }}
    match std::panic::catch_unwind(|| {function.name}({args})) {{
        Ok(value) => {{ unsafe {{ *result = value; }} 0 }}
        Err(_) => 2,
    }}
}}
"""
    )
    header = f"""#pragma once
#include <stdint.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {{
#endif
/* 0 = ok, 1 = invalid pointer or arity, 2 = integer operation failed */
int32_t {symbol}(const int64_t *inputs, size_t count, int64_t *result);
#ifdef __cplusplus
}}
#endif
"""
    if destination.exists():
        raise ValueError("绑定目录已存在，请指定新目录")
    ext = ".dylib" if sys.platform == "darwin" else ".dll" if sys.platform == "win32" else ".so"
    manifest = {
        "symbol": symbol,
        "arguments": function.args,
        "library": "libferry" + ext,
        "source": function.lang,
    }
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        build = Path(tmp) / "binding"
        build.mkdir()
        (build / "port.rs").write_text(rust, encoding="utf-8")
        (build / "ferry.h").write_text(header, encoding="utf-8")
        (build / "binding.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        subprocess.run(
            [
                "rustc",
                "--edition=2021",
                "--crate-type",
                "cdylib",
                "-O",
                "-C",
                "overflow-checks=on",
                "port.rs",
                "-o",
                manifest["library"],
            ],
            cwd=build,
            check=True,
            timeout=120,
        )
        build.rename(destination)
    return manifest


def load(folder):
    info = json.loads((folder / "binding.json").read_text(encoding="utf-8"))
    lib = ctypes.CDLL(str((folder / info["library"]).resolve()))
    apply = getattr(lib, info["symbol"])
    apply.argtypes = (ctypes.POINTER(ctypes.c_int64), ctypes.c_size_t, ctypes.POINTER(ctypes.c_int64))
    apply.restype = ctypes.c_int32

    def invoke(*args):
        if len(args) != len(info["arguments"]) or any(
            type(n) is not int or not -(2**63) <= n < 2**63 for n in args
        ):
            raise ValueError("参数个数或整数范围不符")
        output = ctypes.c_int64()
        status = apply((ctypes.c_int64 * len(args))(*args), len(args), ctypes.byref(output))
        if status:
            raise ArithmeticError(f"Rust 返回状态 {status}")
        return output.value

    return invoke
