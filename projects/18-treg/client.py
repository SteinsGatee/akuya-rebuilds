#!/usr/bin/env python3
"""Local client. Server-side capabilities and workstation commands deliberately have separate paths."""

import argparse
import json
import os
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, quote
from urllib.request import Request, HTTPRedirectHandler, ProxyHandler, build_opener

from catalog import install, valid_id
from protocols import Fault


class Direct(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def request(port, token, path, payload=None):
    if type(port) is not int or not 1 <= port <= 65535 or not path.startswith(("/v1/", "/mcp")):
        raise ValueError("客户端只连接本机网关")
    data = None if payload is None else json.dumps(payload).encode()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}
    req = Request(f"http://127.0.0.1:{port}" + path, data, headers)
    with build_opener(ProxyHandler({}), Direct()).open(req, timeout=15) as response:
        return json.load(response)


def arguments(text):
    return json.loads(Path(text[1:]).read_text(encoding="utf-8") if text.startswith("@") else text)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--port", type=int, default=4180)
    modes = cli.add_subparsers(dest="mode", required=True)
    for name in ("list", "skills"):
        modes.add_parser(name).add_argument("query", default="", nargs="?")
    modes.add_parser("calls")
    modes.add_parser("usage")
    for mode in ("show", "skill"):
        modes.add_parser(mode).add_argument("name")
    download = modes.add_parser("install")
    download.add_argument("name")
    download.add_argument("destination", type=Path)
    for mode in ("local", "runs", "run"):
        parser = modes.add_parser(mode)
        parser.add_argument("registry", type=Path)
        if mode == "run":
            parser.add_argument("name")
            parser.add_argument("arguments")
    call = modes.add_parser("call")
    call.add_argument("name")
    call.add_argument("arguments")
    args = cli.parse_args()
    try:
        token = os.environ["DESK_TOKEN"]

        def get(path):
            return request(args.port, token, path)

        if args.mode in ("local", "run", "runs"):
            from local_cli import Runner

            runner = Runner(args.registry, get("/v1/local-grants"))
            if args.mode == "run":
                result = runner.run(args.name, arguments(args.arguments))
            else:
                result = runner.list() if args.mode == "local" else runner.history()
        elif args.mode == "skills":
            result = get("/v1/skills?" + urlencode({"q": args.query}))
        elif args.mode in ("skill", "install"):
            if not valid_id(args.name):
                raise ValueError("技能名无效")
            skill = get("/v1/skills/" + args.name)
            result = install(skill, args.name, args.destination) if args.mode == "install" else skill
        elif args.mode == "list":
            result = get("/v1/tools?" + urlencode({"q": args.query}))
        elif args.mode == "show":
            result = get("/v1/tools/" + quote(args.name, safe=""))
        elif args.mode == "calls":
            result = get("/v1/calls")
        elif args.mode == "call":
            result = request(
                args.port, token, "/v1/call/" + quote(args.name, safe=""), arguments(args.arguments)
            )
        else:
            result = get("/v1/usage")
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except Fault as e:
        cli.error(json.dumps(e.error, ensure_ascii=False))
    except HTTPError as e:
        cli.error(e.read().decode("utf-8"))
    except (ValueError, KeyError, URLError, OSError) as e:
        cli.error(str(e))


if __name__ == "__main__":
    main()
