"""Foreground operator for one or several explicitly shared desks.

Pairing is performed once before reading MCP requests. Neither the source URLs
nor the one-time codes are parameters that an MCP tool can modify.
"""

import argparse
import asyncio
import base64
import getpass
import json
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

import aiohttp

from terminal_view import ansi, kitty, live, sixel


def origin(value):
    u = urlsplit(value)
    if (
        u.scheme not in ("http", "https")
        or not u.hostname
        or u.username is not None
        or u.password is not None
        or u.path not in ("", "/")
        or u.query
        or u.fragment
    ):
        raise ValueError("Use a single HTTP(S) origin, without a path or credentials")
    if u.scheme == "http" and u.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("Use HTTPS for nonlocal connections")
    return value.rstrip("/")


class Desk:
    def __init__(self, url):
        self.url = origin(url)
        self.info = {}
        self.frame = None
        self.snapshots = asyncio.Queue()
        self.receipts = asyncio.Queue()
        self.ack = asyncio.Event()
        self.closed = False

    @property
    def available_inbox(self):
        return bool(
            self.info.get("demo")
            and self.info.get("inbox")
            and not self.info.get("paused")
            and not self.closed
        )

    async def connect(self, client, code, kind="terminal"):
        self.ws = await client.ws_connect(
            self.url + "/desk",
            origin=self.url,
            headers={"X-Pairdesk-Client": kind},
            max_msg_size=64 * 1024 * 1024,
            heartbeat=15,
        )
        await self.ws.send_str(code)
        for state in ("pending", "active"):
            message = await self.ws.receive()
            if message.type != aiohttp.WSMsgType.TEXT or message.json().get("state") != state:
                await self.ws.close()
                raise ValueError("The host did not approve the pairing")
            self.info = message.json()
        self.reader = asyncio.create_task(self.read())
        return self

    async def read(self):
        try:
            async for msg in self.ws:
                if msg.type == aiohttp.WSMsgType.BINARY:
                    if msg.data.startswith(b"\x89PNG"):
                        self.snapshots.put_nowait(msg.data)
                    else:
                        self.frame = msg.data
                elif msg.type == aiohttp.WSMsgType.TEXT:
                    data = msg.json()
                    if data["state"] == "settings":
                        self.info = data
                        if data.get("paused"):
                            self.frame = None
                        self.ack.set()
                    elif data["state"] == "delivery":
                        self.receipts.put_nowait(data)
                    elif data["state"] == "practice":
                        self.practice = data
        finally:
            self.closed = True
            self.snapshots.put_nowait(None)
            self.receipts.put_nowait(None)
            self.ack.set()

    async def snapshot(self):
        if self.closed or self.info.get("paused"):
            raise ValueError("Desk unavailable")
        await self.ws.send_json({"kind": "snapshot"})
        data = await asyncio.wait_for(self.snapshots.get(), 15)
        if not data:
            raise ValueError("Host disconnected")
        return data

    async def select(self, screen):
        if self.closed or self.info.get("paused"):
            raise ValueError("Desk unavailable")
        if type(screen) is not int or not 1 <= screen <= len(self.info["displays"]):
            raise ValueError("Monitor is not being shared")
        self.ack.clear()
        await self.ws.send_json({"kind": "settings", "screen": screen - 1})
        await asyncio.wait_for(self.ack.wait(), 5)
        if self.info["screen"] != screen - 1:
            raise ValueError("Host declined monitor switch")

    async def point(self, x, y, click=False):
        if not self.info["control"]:
            raise ValueError("View-only session")
        if not all(isinstance(n, (int, float)) and 0 <= n <= 1 for n in (x, y)):
            raise ValueError("Coordinates should be between 0 and 1")
        await self.ws.send_json({"kind": "move", "x": x, "y": y})
        if click:
            for pressed in [True, False]:
                await self.ws.send_json({"kind": "button", "value": 0, "down": pressed})

    async def close(self):
        await self.ws.close()
        await self.reader


def status(desks):
    return [
        {
            "desk": i,
            "screen": d.info["screen"] + 1,
            "displays": d.info["displays"],
            "control": d.info["control"],
            "paused": d.info["paused"],
            "closed": d.closed,
        }
        for i, d in enumerate(desks, 1)
    ]


def tools(inputs):
    definitions = [
        ("desk_list", "列出本次已确认的设备及屏幕。", {}),
        ("desk_preview", "取得一台已授权设备的当前 PNG。", {"desk": {"type": "integer"}}),
        (
            "desk_screen",
            "切换至共享端指定的显示器。",
            {"desk": {"type": "integer"}, "screen": {"type": "integer"}},
        ),
    ]
    if inputs:
        definitions.append(
            (
                "desk_click",
                "在明确授权的设备上左击一次，x 和 y 分别为 0 到 1 的相对坐标。",
                {"desk": {"type": "integer"}, "x": {"type": "number"}, "y": {"type": "number"}},
            )
        )
    return [
        {
            "name": name,
            "description": desc,
            "inputSchema": {
                "type": "object",
                "properties": props,
                "required": list(props),
                "additionalProperties": False,
            },
        }
        for name, desc, props in definitions
    ]


async def rpc(req, desks, inputs):
    if "id" not in req:
        return None
    method = req.get("method")
    params = req.get("params", {})
    reply = {"jsonrpc": "2.0", "id": req["id"]}
    if method == "initialize":
        reply["result"] = {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "pairdesk", "version": "0.2.0"},
        }
    elif method == "ping":
        reply["result"] = {}
    elif method == "tools/list":
        reply["result"] = {"tools": tools(inputs)}
    elif method == "tools/call":
        try:
            action = params["name"]
            args = params.get("arguments", {})
            if action != "desk_list":
                index = args["desk"]
                if type(index) is not int or not 1 <= index <= len(desks):
                    raise ValueError("Unknown desk")
                desk = desks[index - 1]
            if action == "desk_preview":
                data = await desk.snapshot()
                content = {
                    "type": "image",
                    "mimeType": "image/png",
                    "data": base64.b64encode(data).decode(),
                }
            else:
                if action == "desk_screen":
                    await desk.select(args["screen"])
                elif action == "desk_click" and inputs:
                    await desk.point(args["x"], args["y"], True)
                elif action != "desk_list":
                    raise ValueError("Tool unavailable")
                content = {"type": "text", "text": json.dumps(status(desks))}
            reply["result"] = {"content": [content]}
        except (ValueError, KeyError, TypeError, TimeoutError, ConnectionError) as e:
            reply["result"] = {"isError": True, "content": [{"type": "text", "text": str(e)}]}
    else:
        reply["error"] = {"code": -32601, "message": "Unknown method"}
    return reply


async def run(args):
    async with aiohttp.ClientSession() as http:
        desks = []
        try:
            for i, url in enumerate(args.urls, 1):
                env = f"PAIRDESK_CODE_{i}"
                code = os.environ.pop(env, None)
                if not code:
                    if args.mode == "mcp":
                        raise ValueError(f"Set {env} for this session")
                    code = getpass.getpass(f"{url} 一次性连接码 > ")
                kind = {"mcp": "agent", "gallery": "gallery"}.get(args.mode, "terminal")
                try:
                    desks.append(await Desk(url).connect(http, code, kind))
                except (ValueError, aiohttp.ClientError) as exc:
                    if args.mode != "gallery":
                        raise
                    print(f"设备 {i} 未加入本次设备墙 · {exc}", file=sys.stderr, flush=True)
            if not desks:
                raise ValueError("没有获准连接的主机")
            if args.mode == "gallery":
                from wall import run_wall

                await run_wall(desks, args.allow_clicks)
                return
            if args.mode == "mcp":
                while line := await asyncio.to_thread(sys.stdin.readline):
                    try:
                        reply = await rpc(json.loads(line), desks, args.allow_clicks)
                    except (TypeError, ValueError):
                        reply = {
                            "jsonrpc": "2.0",
                            "id": None,
                            "error": {"code": -32700, "message": "Invalid request"},
                        }
                    if reply:
                        print(json.dumps(reply, ensure_ascii=False), flush=True)
                return
            if args.mode == "snapshot":
                data = await desks[0].snapshot()
                with Path(args.out).open("xb") as file:
                    file.write(data)
                return
            if args.live:
                await live(desks, args.mode, args.columns)
                return
            if args.mode in ("kitty", "sixel"):
                encode = kitty if args.mode == "kitty" else sixel
                print(encode(await desks[0].snapshot()), flush=True)
                return
            print("\033[?25l", end="")
            try:
                while not all(d.closed for d in desks):
                    view = []
                    for i, d in enumerate(desks, 1):
                        view.append(
                            f"{i} · {d.url}   "
                            + (
                                "disconnected"
                                if d.closed
                                else "paused"
                                if d.info["paused"]
                                else "live"
                            )
                        )
                        if d.frame and not d.closed:
                            view.extend(ansi(d.frame, args.columns))
                    print("\033[H" + "\n".join(view) + "\033[J", flush=True)
                    await asyncio.sleep(0.2)
            finally:
                print("\033[?25h", end="")
        finally:
            for d in desks:
                await d.close()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("mode", choices=["wall", "snapshot", "kitty", "sixel", "mcp", "gallery"])
    p.add_argument("urls", nargs="+")
    p.add_argument("--columns", type=int, default=68)
    p.add_argument(
        "--live", action="store_true", help="interactive read-only terminal view with zoom and pan"
    )
    p.add_argument("--out", default="desk.png")
    p.add_argument(
        "--allow-clicks",
        action="store_true",
        help="allow single clicks in gallery or MCP on control-approved connections",
    )
    args = p.parse_args()
    if args.columns < 1:
        p.error("列宽须大于零")
    if args.live and args.mode not in ("wall", "kitty", "sixel"):
        p.error("--live 只用于终端画面")
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        pass
