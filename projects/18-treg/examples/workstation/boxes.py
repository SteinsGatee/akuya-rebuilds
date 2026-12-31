"""A deterministic, local CLI. Read a JSON object and print a single JSON result."""

import json
import sys

params = json.load(sys.stdin)
items, capacity = params["pieces"], params["capacity"]
boxes = (items + capacity - 1) // capacity
remaining = boxes * capacity - items
print(json.dumps({"boxes": boxes, "last": capacity - remaining if boxes else 0, "space": remaining}))
