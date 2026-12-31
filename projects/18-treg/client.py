#!/usr/bin/env python3
"""Local REST client. Uses DESK_TOKEN, never the upstream service credentials."""
import argparse
import json
import os
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, quote
from urllib.request import Request, urlopen


def request(port, token, path, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    with urlopen(Request(f"http://127.0.0.1:{port}" + path, data, headers), timeout=15) as response:
        return json.load(response)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--port", type=int, default=4180)
    modes = cli.add_subparsers(dest="mode", required=True)
    modes.add_parser("list").add_argument("query", default="", nargs="?")
    modes.add_parser("calls")
    modes.add_parser("show").add_argument("name")
    modes.add_parser("usage")
    call = modes.add_parser("call")
    call.add_argument("name")
    call.add_argument("arguments")
    args = cli.parse_args()
    try:
        token = os.environ["DESK_TOKEN"]
        if args.mode == "list":
            result = request(args.port, token, "/v1/tools?" + urlencode({"q":args.query}))
        elif args.mode == "show":
            result = request(args.port,token,"/v1/tools/"+quote(args.name,safe=""))
        elif args.mode == "calls":
            result = request(args.port,token,"/v1/calls")
        elif args.mode == "call":
            result = request(args.port, token, "/v1/call/" + quote(args.name, safe=""), json.loads(args.arguments))
        else:
            result = request(args.port, token, "/v1/usage")
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except HTTPError as e:
        cli.error(e.read().decode("utf-8"))
    except (ValueError, KeyError, URLError) as e:
        cli.error(str(e))
