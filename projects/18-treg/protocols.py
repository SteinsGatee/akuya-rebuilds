"""Discover Streamable HTTP MCP and OpenAPI operations. Trust the configured base, never a schema URL."""
from contextlib import contextmanager
import json
import re
from urllib.error import URLError, HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request


LIMIT = 2 * 1024 * 1024
VERSIONS = ("2025-11-25","2025-06-18","2025-03-26")


class Fault(Exception):
    def __init__(self, status, code, detail, trace=None):
        self.status = status
        self.error = {"code": code, "detail": detail}
        if trace:
            self.error["trace"] = trace
        super().__init__(detail)


def dumps(value):
    return json.dumps(value, allow_nan=False, ensure_ascii=False, separators=(",", ":"))


def need(valid, message):
    if not valid:
        raise ValueError(message)


def clean(data, secrets):
    # Never relay a provider key, including an escaped string from an echo endpoint.
    encoded = dumps(data)
    if any(dumps(value)[1:-1] in encoded for value in secrets):
        raise Fault(502, "secret_in_response", "供应方响应含私有凭据，已拦截")
    return data


@contextmanager
def response(http, request):
    try:
        with http.open(request, timeout=10) as stream:
            yield stream
    except HTTPError as error:
        error.close()
        raise Fault(502, "provider_http", f"供应方返回 HTTP {error.code}") from None
    except (TimeoutError, URLError):
        raise Fault(504, "provider_unreachable", "供应方连接失败或超时") from None
    except (ValueError, RecursionError):
        raise Fault(502, "provider_json", "供应方未返回有效的 JSON") from None


def read_json(stream):
    raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise Fault(502, "large_response", "供应方响应超过 2 MiB")
    return json.loads(raw)


def event(stream, request_id):
    pieces, total = [], 0
    while raw := stream.readline(LIMIT+1):
        total += len(raw)
        if total > LIMIT:
            raise Fault(502,"large_response","供应方事件流超过 2 MiB")
        line = raw.decode("utf-8").rstrip("\r\n")
        if line.startswith("data:"):
            pieces.append(line[5:].lstrip(" "))
        elif not line and pieces:
            packet = json.loads("\n".join(pieces))
            pieces.clear()
            if isinstance(packet,dict) and packet.get("id") == request_id:
                return packet
    raise Fault(502,"mcp_incomplete","事件流缺少对应响应")


class Mcp:
    def __init__(self, http, provider):
        self.http = http
        self.url, headers = provider
        self.headers = {**headers, "Accept":"application/json, text/event-stream", "Content-Type":"application/json"}
        self.serial = 0
        result = self.send("initialize", {"protocolVersion":VERSIONS[0], "capabilities":{},
                            "clientInfo":{"name":"relay-desk","version":"2.0.0"}})
        if result.get("protocolVersion") not in VERSIONS:
            raise Fault(502,"mcp_version","供应方协议版本不受支持")
        self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        self.send("notifications/initialized", {}, notify=True)

    def send(self, method, params, notify=False):
        packet = {"jsonrpc":"2.0", "method":method, "params":params}
        if not notify:
            self.serial += 1
            packet["id"] = self.serial
        with response(self.http, Request(self.url, dumps(packet).encode(), self.headers)) as stream:
            if notify:
                return
            if method == "initialize" and stream.headers.get("Mcp-Session-Id"):
                self.headers["Mcp-Session-Id"] = stream.headers["Mcp-Session-Id"]
            if stream.headers.get_content_type() == "text/event-stream":
                result = event(stream, self.serial)
            else:
                result = read_json(stream)
        if (not isinstance(result,dict) or result.get("jsonrpc") != "2.0" or result.get("id") != self.serial or
                not isinstance(result.get("result"),dict)):
            raise Fault(502,"mcp_response","供应方未按 MCP 协议返回本次请求的结果")
        return result["result"]

    def list(self):
        catalog, cursors, params = {}, set(), {}
        while True:
            page = self.send("tools/list",params)
            need(isinstance(page.get("tools"),list),"供应方 tools/list 格式错误")
            for tool in page["tools"]:
                name = tool["name"]
                need(name not in catalog, f"MCP 工具名重复 {name}")
                catalog[name] = {"kind":"mcp","remote":name,"description":tool.get("description") or name,
                                 "schema":tool["inputSchema"]}
            cursor = page.get("nextCursor")
            if not cursor:
                return catalog
            need(cursor not in cursors, "MCP 工具分页游标重复")
            cursors.add(cursor)
            params = {"cursor":cursor}

    def call(self, name, args):
        result = self.send("tools/call", {"name":name,"arguments":args})
        if result.get("isError"):
            raise Fault(502,"mcp_tool","供应方工具执行失败，请检查供应方日志")
        return result.get("structuredContent", result.get("content", []))


def resolve_refs(schema, document, stack=()):
    if isinstance(schema, list):
        return [resolve_refs(item, document, stack) for item in schema]
    if not isinstance(schema, dict):
        return schema
    if "$ref" in schema:
        reference = schema["$ref"]
        need(reference.startswith("#/") and reference not in stack, "只支持无循环的文档内引用")
        child = document
        for part in reference[2:].split("/"):
            child = child[part.replace("~1","/").replace("~0","~")]
        return resolve_refs(child, document, (*stack,reference))
    return {key:resolve_refs(v,document,stack) for key,v in schema.items()}


def openapi(http, provider, path, selected=None):
    base, headers = provider
    need(re.fullmatch(r"/[\w./-]+",path) and ".." not in path.split("/"), "spec 需要固定的 JSON 路径")
    with response(http, Request(base+path,headers=headers)) as stream:
        definition = read_json(stream)
    need(isinstance(definition,dict) and str(definition.get("openapi","")).startswith("3."),"需要 OpenAPI 3 文档")
    catalog = {}
    for location, spec in definition["paths"].items():
        for method in ("get","post"):
            op = spec.get(method,{})
            name = op.get("operationId")
            if not name or (selected is not None and name not in selected):
                continue
            need(name not in catalog, f"OpenAPI operationId 重复 {name}")
            need(re.fullmatch(r"/[\w./{}-]*",location) and ".." not in location.split("/"), "OpenAPI 路径无效")
            fields, required, query, slots = {}, [], [], []
            for param in spec.get("parameters",[])+op.get("parameters",[]):
                param = resolve_refs(param,definition)
                if param["in"] not in ("path","query"):
                    need(not param.get("required"),"必填的头部或 Cookie 参数需单独部署")
                    continue
                key = param["name"]
                need(key not in fields, "OpenAPI 参数重复 " + key)
                fields[key] = param["schema"]
                need(fields[key].get("type") in ("string","integer","boolean","number"),"路径和查询只支持标量")
                if param["in"] == "path":
                    slots.append(key)
                else:
                    query.append(key)
                if param.get("required") or param["in"] == "path":
                    required.append(key)
            need(set(slots) == set(re.findall(r"{([^{}]+)}",location)),"路径参数定义不完整")
            if "requestBody" in op:
                body = resolve_refs(op["requestBody"],definition)
                need("body" not in fields and method=="post" and "application/json" in body["content"],
                     "POST 请求体需要 application/json，且不能有同名 body 参数")
                fields["body"] = body["content"]["application/json"]["schema"]
                if body.get("required"):
                    required.append("body")
            catalog[name] = {"kind":"openapi", "remote":name, "path":location, "method":method.upper(),
                             "query":query, "slots":slots, "description":op.get("summary") or op.get("description") or name,
                             "schema":{"type":"object","properties":fields,"required":required,"additionalProperties":False}}
    return catalog


def inventory(http, provider, config, selected=None):
    if config["kind"] == "mcp":
        return Mcp(http,provider).list()
    if config["kind"] == "openapi":
        return openapi(http,provider,config["spec"],selected)
    raise ValueError("kind 需要为 mcp 或 openapi")


def invoke(http, provider, spec, arguments):
    if spec.get("kind") == "mcp":
        return Mcp(http,provider).call(spec["remote"],arguments)
    base, headers = provider
    path = spec["path"]
    if spec.get("kind") == "openapi":
        for key in spec["slots"]:
            value = str(arguments[key])
            if value in (".","..") or any(c in value for c in "/\\%"):
                raise Fault(400,"invalid_path","路径参数必须是单个普通路径段")
            path = path.replace("{"+key+"}",quote(value,safe=""))
        query = {k:arguments[k] for k in spec["query"] if k in arguments}
        body = arguments.get("body")
    else:
        query = arguments if spec["method"] == "GET" else {}
        body = arguments if spec["method"] == "POST" else None
    if query:
        path += "?" + urlencode({k:str(v).lower() if isinstance(v,bool) else v for k,v in query.items()})
    if body is not None:
        headers = {**headers, "Content-Type":"application/json"}
    req = Request(base + path, dumps(body).encode() if body is not None else None, headers, method=spec["method"])
    with response(http, req) as stream:
        return read_json(stream)
