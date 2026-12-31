"""Standalone bridge copied into each crate. Only Python's standard library is needed at runtime."""
import ctypes
from functools import wraps
import inspect
import json
from pathlib import Path

ERRORS = {cls.__name__: cls for cls in (ArithmeticError, ValueError, ZeroDivisionError, KeyError, IndexError, TypeError)}


def native(filename):
    lib = ctypes.CDLL(str(filename))
    lib.ferry_call.argtypes = (ctypes.c_char_p, ctypes.c_size_t)
    lib.ferry_call.restype = ctypes.c_void_p
    lib.ferry_free.argtypes = (ctypes.c_void_p,)
    lib.ferry_free.restype = None

    def invoke(name, arguments):
        content = json.dumps([name, arguments], allow_nan=False, ensure_ascii=False).encode()
        handle = lib.ferry_call(content, len(content))
        try:
            result = json.loads(ctypes.string_at(handle))
        finally:
            lib.ferry_free(handle)
        if "error" in result:
            raise ERRORS.get(result["error"], RuntimeError)(result["message"])
        return result["ok"]
    return invoke


def adapted(original, call):
    signature = inspect.signature(original)

    @wraps(original)
    def invoke(*args, **kwargs):
        bound = signature.bind(*args, **kwargs)
        bound.apply_defaults()
        return call(original.__name__, list(bound.arguments.values()))

    def batch(rows):
        inputs = []
        for row in rows:
            bound = signature.bind(*row)
            bound.apply_defaults()
            inputs.append(list(bound.arguments.values()))
        return call("@batch:"+original.__name__, inputs)

    invoke.batch = batch
    return invoke


def outcome(fn, args, kwargs):
    try:
        return {"ok": fn(*args, **kwargs)}
    except Exception as e:
        return {"error": type(e).__name__, "message": str(e)}


def shadow(original, candidate, path):
    @wraps(original)
    def compare(*args, **kwargs):
        alternate = outcome(candidate, args, kwargs)
        try:
            result = original(*args, **kwargs)
        except Exception as exc:
            actual = {"error":type(exc).__name__, "message":str(exc)}
            raise
        else:
            actual = {"ok":result}
            return result
        finally:
            if "actual" in locals():
                with path.open("a", encoding="utf-8") as file:
                    file.write(json.dumps({"function":original.__name__, "match":actual == alternate}) + "\n")
    return compare


def install(namespace):
    folder = Path(__file__).resolve().parent / "runtime"
    state = json.loads((folder / "active.json").read_text(encoding="utf-8"))
    call = native(folder / state["library"])
    for name in state["functions"]:
        original = namespace[name]
        alternate = adapted(original, call)
        namespace[name] = shadow(original, alternate, folder / "shadow.jsonl") if state["mode"] == "shadow" else alternate
