"""Compare two exported audits, preserving action names and design variables."""
import argparse
from collections import Counter
import json
from pathlib import Path


def compare(before, after):
    removed = Counter(before["actions"]) - Counter(after["actions"])
    added = Counter(after["actions"]) - Counter(before["actions"])
    variables = sorted(set(before["variables"]) | set(after["variables"]))
    return {
        "actionsRemoved": list(removed.elements()), "actionsAdded": list(added.elements()),
        "headingsChanged": before["headings"] != after["headings"],
        "variables": {k: [before["variables"].get(k), after["variables"].get(k)]
                      for k in variables if before["variables"].get(k) != after["variables"].get(k)},
        "colorsAdded": sorted(set(after["colors"]) - set(before["colors"])),
        "issuesAfter": after["issues"],
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("before", type=Path)
    cli.add_argument("after", type=Path)
    args = cli.parse_args()
    try:
        values = [json.loads(f.read_text(encoding="utf-8")) for f in [args.before, args.after]]
        print(json.dumps(compare(*values), ensure_ascii=False, indent=2))
    except (OSError, KeyError, ValueError, TypeError) as e:
        cli.error(str(e))
