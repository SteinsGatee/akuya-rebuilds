"""Resolve an authenticated tool call, reserve its budget, then forward only validated fields."""
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
import hmac
import os
import re
import sqlite3
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler
from uuid import uuid4


from catalog import Catalog
from protocols import Fault, need, clean, inventory, invoke
from schema import check_schema, validate


class Ledger:
    def __init__(self, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS calls (
                trace TEXT PRIMARY KEY, day TEXT, client TEXT, tool TEXT,
                units INTEGER, state TEXT, elapsed_ms INTEGER)""")
            if "team" not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
                db.execute("ALTER TABLE calls ADD COLUMN team TEXT")
            db.execute("CREATE INDEX IF NOT EXISTS usage_by_client ON calls(day,client)")

    @staticmethod
    def day():
        return datetime.now(timezone.utc).date().isoformat()

    def reserve(self, client, tool, units, limit, team=None, team_limit=None):
        trace, today = uuid4().hex, self.day()
        with closing(sqlite3.connect(self.path)) as db, db:
            # Reserve first, before network I/O. Racing calls share the same budget.
            db.execute("BEGIN IMMEDIATE")
            used = db.execute("""SELECT coalesce(sum(units),0) FROM calls
                                 WHERE day=? AND client=? AND state IN ('ok','running')""",
                              (today, client)).fetchone()[0]
            if used + units > limit:
                raise Fault(429, "budget_exhausted", "本次调用会超过当日额度")
            if team:
                taken = db.execute("""SELECT coalesce(sum(units),0) FROM calls
                                    WHERE day=? AND team=? AND state IN ('ok','running')""",
                                   (today, team)).fetchone()[0]
                if taken + units > team_limit:
                    raise Fault(429, "team_budget", "本次调用会超过团队当日额度")
            db.execute("INSERT INTO calls VALUES(?,?,?,?,?,'running',0,?)", (trace,today,client,tool,units,team))
        return trace

    def recent(self, client):
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            return [dict(r) for r in db.execute("""SELECT trace,day,tool,state,units,elapsed_ms FROM calls
                                  WHERE client=? ORDER BY rowid DESC LIMIT 50""",(client,))]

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


def provider(spec, env, secrets):
    url = spec["base"].rstrip("/")
    parts = urlsplit(url)
    need(parts.hostname and not (parts.username or parts.password or parts.query or parts.fragment) and
         (parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1"))),
         "供应方只接受 HTTPS 或本机回环地址")
    headers = {"Accept":"application/json","User-Agent":"relay-desk/2.0"}
    if "token_env" in spec:
        token = read_secret(env,spec["token_env"])
        secrets.add(token)
        if "key_header" in spec:
            need(re.fullmatch(r"(?i)x-[a-z0-9-]+",spec["key_header"]), "密钥头必须采用 X- 开头的自定义名称")
            headers[spec["key_header"]] = token
        else:
            headers["Authorization"] = "Bearer " + token
    return url, headers


def preview(config, env=None):
    env = os.environ if env is None else env
    http, secrets, catalog = build_opener(NoRedirect()), set(), {}
    for name, setup in config.get("providers",{}).items():
        if "kind" not in setup:
            continue
        endpoint = provider(setup,env,secrets)
        catalog[name] = inventory(http,endpoint,setup)
    return clean(catalog,secrets)


class Relay:
    def __init__(self, config, db_path, env=None):
        env = os.environ if env is None else env
        self.providers, self.tools, self.clients, self.routes = {}, {}, {}, {}
        self.secrets = set()
        self.http = build_opener(NoRedirect())
        for name, spec in config.get("providers",{}).items():
            endpoint = provider(spec,env,self.secrets)
            self.providers[name] = endpoint
            if "kind" not in spec:
                continue
            published = spec.get("publish",{})
            need(isinstance(published,dict) and published,f"{name} 需要 publish 显式标明工具和点数")
            raw = clean(inventory(self.http,endpoint,spec,published),self.secrets)
            for remote, price in published.items():
                need(remote in raw,f"{name} 未提供 {remote}")
                self.register(name+"__"+remote, {**raw[remote],"provider":name,"units":price})
        for name, spec in config.get("tools",{}).items():
            need("kind" not in spec and spec["provider"] in self.providers,f"{name} 需要有效的固定 HTTP 供应方")
            need("kind" not in config["providers"][spec["provider"]],"发现式供应方只能通过 publish 发布")
            need(spec["method"] in ("GET","POST"),f"{name} 需要 GET 或 POST")
            need(re.fullmatch(r"/[\w./-]*",spec["path"]) and ".." not in spec["path"].split("/"),f"{name} 需要固定路径")
            schema = {"type":"object","properties":spec.get("fields",{}),"required":spec.get("required",[]),
                      "additionalProperties":False}
            self.register(name,{**spec,"schema":schema})
        for alias, route in config.get("routes",{}).items():
            choices = route["tools"]
            need(alias not in self.tools and re.fullmatch(r"[\w.-]{1,64}",alias), "路由名称冲突或无效")
            need(isinstance(choices,list) and choices and all(t in self.tools for t in choices),"路由只能引用已有的具体工具")
            need(route["policy"] in ("first","lowest_units"),"路由策略为 first 或 lowest_units")
            need(all(self.tools[t]["schema"] == self.tools[choices[0]]["schema"] for t in choices),"路由的输入契约必须相同")
            self.routes[alias] = route
        self.teams = config.get("teams",{})
        for team, policy in self.teams.items():
            need(type(policy["daily_units"]) is int and policy["daily_units"]>=0, "团队额度需要非负整数")
            need(isinstance(policy["allow"],list) and set(policy["allow"])<=self.tools.keys()|self.routes.keys(),
                 f"{team} 的 allow 中存在未知工具")
        for name, spec in config["clients"].items():
            token = read_secret(env,spec["token_env"])
            need(token not in self.secrets,"每个客户端需要独立令牌")
            self.secrets.add(token)
            allowed = spec["allow"]
            need(isinstance(allowed,list) and set(allowed)<=self.tools.keys()|self.routes.keys(),f"{name} 引用了未知工具")
            if "team" in spec:
                need(spec["team"] in self.teams and set(allowed)<=set(self.teams[spec["team"]]["allow"]),
                     "成员权限超出团队范围")
            for alias in set(allowed) & self.routes.keys():
                need(set(allowed).intersection(self.routes[alias]["tools"]),f"{name} 未获准使用路由下的实际工具")
            need(type(spec["daily_units"]) is int and spec["daily_units"]>=0, f"{name} 的 daily_units 需要非负整数")
            self.clients[name] = {**spec, "token":token}
        need(self.clients and (self.tools or config.get("skills") or any(t.get("local_ids") for t in self.teams.values())),
             "请至少设置一个客户端和可用的工具或技能")
        self.catalog = Catalog(Path(db_path).resolve().parent,config,self.clients,self.teams,self.secrets)
        self.ledger = Ledger(db_path)

    def register(self,name,spec):
        need(re.fullmatch(r"[A-Za-z0-9_.-]{1,64}",name) and name not in self.tools, "工具名重复或无效 " + name)
        need(type(spec["units"]) is int and spec["units"]>=0, f"{name} 需要非负整数点数")
        need(isinstance(spec["description"],str) and spec["description"].strip(), f"{name} 缺少说明")
        check_schema(spec["schema"],name)
        need(spec["schema"]["type"]=="object","工具顶层输入必须为对象")
        self.tools[name] = spec

    def authenticate(self,bearer):
        if bearer and bearer.isascii():
            for client,spec in self.clients.items():
                if hmac.compare_digest("Bearer "+spec["token"],bearer):
                    return client
        raise Fault(401,"unauthorized","需要有效的客户端 Bearer 令牌")

    def resolve(self,client,name):
        allowed = self.clients[client]["allow"]
        if not isinstance(name,str) or name not in allowed:
            raise Fault(404,"unknown_tool","当前客户端没有此工具")
        if name not in self.routes:
            return name
        route = self.routes[name]
        available = [k for k in route["tools"] if k in allowed]
        return min(available,key=lambda t:self.tools[t]["units"]) if route["policy"]=="lowest_units" else available[0]

    def list(self,client,query=""):
        tokens, output = query.casefold().split(), []
        for name in self.clients[client]["allow"]:
            target = self.resolve(client,name)
            spec = self.tools[target]
            if not all(token in (name+" "+spec["description"]+" "+spec["provider"]).casefold() for token in tokens):
                continue
            output.append({"name":name,"description":spec["description"],"provider":spec["provider"],
                           "units":spec["units"],"inputSchema":spec["schema"],"target":target,
                           "policy":self.routes.get(name,{}).get("policy","direct")})
        return output

    def usage(self,client):
        return self.ledger.usage(client,self.clients[client]["daily_units"])

    def call(self,client,name,args):
        user = self.clients[client]
        target = self.resolve(client,name)
        spec = self.tools[target]
        validate(spec["schema"],args)
        team = user.get("team")
        trace = self.ledger.reserve(client,target,spec["units"],user["daily_units"],team,
                                    self.teams.get(team,{}).get("daily_units"))
        start = time.monotonic()
        state = "internal"
        try:
            data = clean(invoke(self.http,self.providers[spec["provider"]],spec,args),self.secrets)
            state = "ok"
            return {"trace":trace,"name":name,"target":target,"provider":spec["provider"],"units":spec["units"],"data":data}
        except Fault as exc:
            state = exc.error["code"]
            exc.error["trace"] = trace
            raise
        finally:
            self.ledger.finish(trace,state,round((time.monotonic()-start)*1000))
