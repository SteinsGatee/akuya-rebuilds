"""Resolve an authenticated tool call, reserve its budget, then forward only validated fields."""
from contextlib import closing
from datetime import datetime, timezone
import hmac
import json
import math
import os
import re
import sqlite3
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler
from uuid import uuid4


class Fault(Exception):
    def __init__(self, status, code, detail, trace=None):
        self.status = status
        self.error = {"code": code, "detail": detail}
        if trace:
            self.error["trace"] = trace
        super().__init__(detail)


def need(valid, message):
    if not valid:
        raise ValueError(message)


def dumps(value):
    return json.dumps(value, allow_nan=False, ensure_ascii=False, separators=(",", ":"))


def valid_type(value, kind):
    if kind == "number":
        return type(value) in (int, float) and (type(value) is int or math.isfinite(value))
    return type(value) is {"string": str, "integer": int, "boolean": bool}.get(kind)


def validate(schema, args):
    if not isinstance(args, dict):
        raise Fault(400, "invalid_arguments", "工具输入应为 JSON 对象")
    fields = schema["properties"]
    for key in schema["required"]:
        if key not in args:
            raise Fault(400, "missing_field", f"缺少 {key}")
    for key, value in args.items():
        if key not in fields:
            raise Fault(400, "unknown_field", "包含未声明的参数")
        prop = fields[key]
        if not valid_type(value, prop["type"]):
            raise Fault(400, "invalid_type", f"{key} 需要 {prop['type']}")
        if "enum" in prop and value not in prop["enum"]:
            raise Fault(400, "invalid_value", f"{key} 不在允许范围内")
        if isinstance(value, str):
            if not prop.get("minLength", 0) <= len(value) <= prop.get("maxLength", 65536):
                raise Fault(400, "invalid_length", f"{key} 长度超出范围")
        elif type(value) in (int, float):
            if not prop.get("minimum", -math.inf) <= value <= prop.get("maximum", math.inf):
                raise Fault(400, "invalid_value", f"{key} 数值超出范围")


class Ledger:
    def __init__(self, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS calls (
                trace TEXT PRIMARY KEY, day TEXT, client TEXT, tool TEXT,
                units INTEGER, state TEXT, elapsed_ms INTEGER)""")
            db.execute("CREATE INDEX IF NOT EXISTS usage_by_client ON calls(day,client)")

    @staticmethod
    def day():
        return datetime.now(timezone.utc).date().isoformat()

    def reserve(self, client, tool, units, limit):
        trace, today = uuid4().hex, self.day()
        with closing(sqlite3.connect(self.path)) as db, db:
            # Reserve first, before network I/O. Racing calls share the same budget.
            db.execute("BEGIN IMMEDIATE")
            used = db.execute("""SELECT coalesce(sum(units),0) FROM calls
                                 WHERE day=? AND client=? AND state IN ('ok','running')""",
                              (today, client)).fetchone()[0]
            if used + units > limit:
                raise Fault(429, "budget_exhausted", "本次调用会超过当日额度")
            db.execute("INSERT INTO calls VALUES(?,?,?,?,?,'running',0)", (trace, today, client, tool, units))
        return trace

    def finish(self, trace, state, elapsed):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE calls SET state=?, elapsed_ms=? WHERE trace=?", (state, elapsed, trace))

    def usage(self, client, limit):
        today = self.day()
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""SELECT tool, state, count(*) AS calls, sum(elapsed_ms) AS elapsed_ms,
                                 sum(CASE WHEN state IN ('ok','running') THEN units ELSE 0 END) AS units
                                 FROM calls WHERE client=? AND day=? GROUP BY tool,state ORDER BY tool,state""",
                              (client, today))
            items = [dict(row) for row in rows]
        return {"day": today, "dailyUnits": limit, "remaining": limit - sum(r["units"] for r in items), "groups": items}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_secret(env, name):
    value = env.get(name, "")
    need(isinstance(value, str) and value.isascii() and value.isprintable() and value.strip() == value and value,
         f"请设置有效的环境变量 {name}")
    return value


def schema_for(spec, name):
    props = spec.get("fields", {})
    required = spec.get("required", [])
    need(isinstance(props, dict) and isinstance(required, list) and all(k in props for k in required),
         f"{name} 的 fields 或 required 有误")
    for key, prop in props.items():
        need(isinstance(prop, dict) and prop.get("type") in ("integer", "string", "number", "boolean"),
             f"{name}.{key} 的字段类型不支持")
        kind = prop["type"]
        allowed = {"type", "description", "enum"}
        if kind == "string":
            allowed |= {"minLength", "maxLength"}
            low, high = prop.get("minLength", 0), prop.get("maxLength", 65536)
            need(type(low) is int and type(high) is int and 0 <= low <= high, "字段长度无效")
        if kind in ("integer", "number"):
            allowed |= {"minimum", "maximum"}
            for attr in ("minimum", "maximum"):
                if attr in prop:
                    need(valid_type(prop[attr], "number"), "字段范围需要数值")
            need(prop.get("minimum", -math.inf) <= prop.get("maximum", math.inf), "数值范围无效")
        need(not set(prop) - allowed, f"{name}.{key} 含不支持的约束")
        if "enum" in prop:
            need(isinstance(prop["enum"], list) and prop["enum"] and all(valid_type(v, kind) for v in prop["enum"]),
                 f"{name}.{key} 枚举无效")
    return {"type": "object", "properties": props, "required": required, "additionalProperties": False}


class Relay:
    def __init__(self, config, db_path, env=None):
        env = os.environ if env is None else env
        self.providers, self.tools, self.clients = {}, {}, {}
        self.secrets = set()
        for name, spec in config["providers"].items():
            url = spec["base"].rstrip("/")
            parts = urlsplit(url)
            need(parts.hostname and not (parts.username or parts.password or parts.query or parts.fragment) and
                 (parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1"))),
                 f"{name} 只接受 HTTPS 或本机回环地址")
            headers = {"Accept": "application/json", "User-Agent": "relay-desk/1.0"}
            if "token_env" in spec:
                secret = read_secret(env, spec["token_env"])
                self.secrets.add(secret)
                headers["Authorization"] = "Bearer " + secret
            self.providers[name] = (url, headers)
        for name, spec in config["tools"].items():
            need(re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", name), "工具名应为 1 到 64 个英文标识符字符")
            need(spec["provider"] in self.providers, f"{name} 的 provider 不存在")
            need(spec["method"] in ("GET", "POST"), f"{name} 需要 GET 或 POST")
            need(isinstance(spec["description"], str) and spec["description"].strip(), f"{name} 缺少说明")
            need(re.fullmatch(r"/[\w./-]*", spec["path"]) and ".." not in spec["path"].split("/"),
                 f"{name} 的路径应为固定路径")
            need(type(spec["units"]) is int and spec["units"] >= 0, f"{name} 的 units 需为非负整数")
            self.tools[name] = {**spec, "schema": schema_for(spec, name)}
        for name, spec in config["clients"].items():
            token = read_secret(env, spec["token_env"])
            need(token not in self.secrets, "客户端需要独立令牌，不能和其他客户端或供应方共用")
            self.secrets.add(token)
            need(isinstance(spec["allow"], list) and all(t in self.tools for t in spec["allow"]),
                 f"{name} 的 allow 应只包含已声明工具")
            need(type(spec["daily_units"]) is int and spec["daily_units"] >= 0, f"{name} 的 daily_units 需要非负整数")
            self.clients[name] = {**spec, "token": token}
        need(self.clients and self.tools, "请至少设置一个客户端和工具")
        self.ledger = Ledger(db_path)
        self.http = build_opener(NoRedirect())

    def authenticate(self, bearer):
        if bearer and bearer.isascii():
            for client, spec in self.clients.items():
                if hmac.compare_digest("Bearer " + spec["token"], bearer):
                    return client
        raise Fault(401, "unauthorized", "需要有效的客户端 Bearer 令牌")

    def list(self, client, query=""):
        tokens = query.lower().split()
        return [{"name": name, "description": spec["description"], "provider": spec["provider"],
                 "units": spec["units"], "inputSchema": spec["schema"]}
                for name, spec in self.tools.items() if name in self.clients[client]["allow"] and
                all(word in (name + " " + spec["description"]).lower() for word in tokens)]

    def usage(self, client):
        return self.ledger.usage(client, self.clients[client]["daily_units"])

    def forward(self, spec, arguments):
        base, headers = self.providers[spec["provider"]]
        url = base + spec["path"]
        if spec["method"] == "GET":
            query = urlencode({k: str(v).lower() if isinstance(v, bool) else v for k, v in arguments.items()})
            req = Request(url + ("?" + query if query else ""), headers=headers)
        else:
            req = Request(url, dumps(arguments).encode(), {**headers, "Content-Type": "application/json"})
        try:
            with self.http.open(req, timeout=10) as reply:
                raw = reply.read(2_097_153)
                if len(raw) > 2_097_152:
                    raise Fault(502, "large_response", "供应方响应超过 2 MiB")
                payload = json.loads(raw)
                # Refuse misconfigured echo endpoints that return a private bearer.
                encoded = dumps(payload)
                if any(token in encoded for token in self.secrets):
                    raise Fault(502, "secret_in_response", "供应方响应含私有凭据，已拦截")
                return payload
        except HTTPError as e:
            raise Fault(502, "provider_http", f"供应方返回 HTTP {e.code}") from None
        except (TimeoutError, URLError):
            raise Fault(504, "provider_unreachable", "供应方连接失败或超时") from None
        except (ValueError, RecursionError):
            raise Fault(502, "provider_json", "供应方未返回有效的 JSON") from None

    def call(self, client, name, args):
        user = self.clients[client]
        if not isinstance(name, str) or name not in user["allow"]:
            raise Fault(404, "unknown_tool", "当前客户端没有此工具")
        spec = self.tools[name]
        validate(spec["schema"], args)
        trace = self.ledger.reserve(client, name, spec["units"], user["daily_units"])
        start = time.monotonic()
        state = "internal"
        try:
            data = self.forward(spec, args)
            state = "ok"
            return {"trace": trace, "units": spec["units"], "data": data}
        except Fault as exc:
            state = exc.error["code"]
            exc.error["trace"] = trace
            raise
        finally:
            self.ledger.finish(trace, state, round((time.monotonic() - start) * 1000))
