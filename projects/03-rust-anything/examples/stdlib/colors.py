"""Line adapter only: invoke the host CPython module, including its actual rounding."""

import colorsys
import json
import sys

if sys.implementation.name != "cpython":
    raise RuntimeError("This example expects the CPython standard library")
for line in sys.stdin:
    request = json.loads(line)
    key = request["function"]
    if key not in colorsys.__all__:
        raise ValueError(key)
    result = getattr(colorsys, key)(*request["args"])
    print(json.dumps({"i": request["i"], "value": result}, allow_nan=False))
