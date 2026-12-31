# Relay Desk · Agent 工具网关

给 Agent 一个入口和一枚客户端令牌，它能查到获准使用的工具、价格和参数，再发起实际调用。供应方密钥留在网关。独立实现，产品思路来自 [treg](https://github.com/superdesigndev/treg)。

## 先跑一笔配送估算

需要 Python 3.11 以上，无第三方依赖。

```sh
python3 demo.py
sh test.sh
```

演示在本机临时启动库存、运费和网关三个 HTTP 服务，自动生成临时凭据并在退出时回收。访客只能查库存，采购员能查库存和询价。示例商品 A-10 每件 350 克，寄 3 件走普通配送，运费 10.50 元。两次调用合计花 4 点，今天还剩 36 点。

## 运行自己的网关

从 [examples/desk.toml](examples/desk.toml) 开始。下面的命令在同一个终端运行。演示中的令牌只用于本次本地运行。

```sh
export STOCKROOM_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export DESK_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export GUEST_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
python3 examples/providers.py &
providers_pid=$!
python3 gateway.py examples/desk.toml &
gateway_pid=$!
```

看到两个服务启动后，可以直接用客户端查询。

```sh
python3 client.py list 库存
python3 client.py call check_stock '{"sku":"A-10"}'
python3 client.py call quote_delivery '{"grams":1050,"speed":"regular"}'
python3 client.py usage
DESK_TOKEN="$GUEST_TOKEN" python3 client.py list
kill "$gateway_pid" "$providers_pid"
```

配置提供三层约束。

1. `providers` 定义固定 HTTPS 基址和可选的 `token_env`，网关按 Bearer 方式转发对应的供应方凭据。演示服务也可用回环 HTTP 地址。
2. `tools` 定义固定 GET 或 POST 路径、说明、点数、必填项和扁平字段。支持 string、integer、number、boolean、枚举、字符串长度及数值范围。GET 参数编码为查询，POST 发送 JSON。工具不能从输入中更换目标地址。
3. `clients` 定义独立的客户端令牌环境变量、允许的工具名和每日点数。配置文件里只写环境变量名。更改配置后重启网关。

## 接入协议

所有请求都需要 `Authorization: Bearer <客户端令牌>`。服务只监听 `127.0.0.1`，拒绝带浏览器 Origin 的请求。MCP 客户端使用 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) 地址 `http://127.0.0.1:4180/mcp`，将客户端令牌放入请求头。服务支持无状态初始化、工具发现和调用，结果同时提供文本与结构化 JSON。

| REST 接口 | 功能 |
| --- | --- |
| `GET /v1/tools?q=库存` | 按工具名与描述检索，仅返回获准使用的工具 |
| `POST /v1/call/check_stock` | 请求体为参数对象，返回追踪号、点数、供应方数据 |
| `GET /v1/usage` | 当前客户端的当日余额、调用次数、累计耗时与错误类型 |

## 额度与排查

点数仅用于本地限额，不进行真实支付。SQLite 台账保存在配置文件旁的 `usage.sqlite`，按 UTC 日期和客户端名统计。请求转发前用事务预留额度，成功才计费，普通失败会归还预留。若进程在调用期间中止，未完成的记录会保留到当天结束，避免重启后重复计费。台账记录工具名、追踪号、状态、耗时和点数，不记录业务参数和响应正文。

参数错误返回 400，缺少认证返回 401，无权访问或找不到工具返回 404，额度不足返回 429。供应方异常返回 502 或 504，响应带有可查的 `trace`。网关拒绝供应方重定向及超过 2 MiB 的返回体。请只接入可信、明确约定返回内容的服务。对可能产生外部副作用的工具，先在调用方完成必要确认。

## 从 MCP 与 OpenAPI 自动发现工具

[network.toml](examples/network.toml) 把独立的两个服务汇到同一目录。终端里生成四枚仅供本次演示的令牌，启动两个本机供应方，再只读查询各自可用的工具。

```sh
export BOOK_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export MARKET_KEY="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export DESK_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export GUEST_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
python3 examples/network.py &
providers_pid=$!
```

看到 4191、4192 服务启动后执行以下命令。

```sh
python3 gateway.py examples/network.toml --discover
python3 gateway.py examples/network.toml &
gateway_pid=$!
```

网关启动时再读一次目录。只有 `publish` 明确列出并标明点数的工具，才会以 `供应方__工具名` 出现。例子中供应方的 `private` 工具只在发现结果出现。

```sh
python3 client.py --port 4190 list
python3 client.py --port 4190 show stock
python3 client.py --port 4190 call stock '{"sku":"纸卡 #3"}'
DESK_TOKEN="$GUEST_TOKEN" python3 client.py --port 4190 call stock '{"sku":"纸卡 #3"}'
python3 client.py --port 4190 call market__dispatch '{"warehouse":"东京 1","rush":true,"body":{"lines":[{"sku":"A","qty":3}]}}'
python3 client.py --port 4190 calls
kill "$gateway_pid" "$providers_pid"
```

- 管理员可选两个库存服务，`lowest_units` 选择 1 点的 OpenAPI 服务。访客只获准访问 2 点的 MCP 服务，仍通过同一个 `stock` 名称调用。`first` 策略会使用列表中第一个获准的目标。只有输入契约相同的工具才能放进同一路由，业务含义和返回结构需要维护者核对。调用失败时不会再发给第二家。
- `GET /v1/tools/stock` 提前给出真实目标、策略和价格。调用结果回传 `target`、`provider`、`trace` 与实际点数。`GET /v1/calls` 只列当前成员最近 50 笔调用，包含失败尝试。点数字段是该工具的报价，实际扣额按 `usage` 中的成功与在途项计算。
- 成员可以归属于 `teams` 指定的团队。成员清单不能超出团队授权，个人和团队的日额度必须同时满足。共享额度在同一个数据库事务内预留，适用于并发请求。
- MCP 供应方使用 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)，支持握手、协商版本、会话 ID、分页发现、JSON 或 SSE 返回，调用时使用独立会话。`token_env` 可选，默认发送 Bearer。需要自定义认证头时配置 `key_header`，如 `X-Api-Key`。
- [OpenAPI 3](https://spec.openapis.org/oas/v3.1.0.html) 供应方用 `spec` 指定同一基址下的 JSON 路径。支持带 operationId 的 GET 和 POST，标量路径与查询参数、JSON 请求体、内部无循环引用和嵌套数组与对象。其他服务器地址和远程引用不会被主动加载。输入约束目前包含类型、枚举、长度、取值范围和必填字段。复杂组合约束需要单独适配。使用 `body` 传 JSON 请求体。

## 本轮对照与验证

对照 [2026-12-31 的上游说明](https://github.com/superdesigndev/treg/blob/1e9861103ba3182714813b75dcd6eb9ce5856ecd/README.md)，这轮补了供应方发现、按成员可见范围选价、共享额度、工具明细和个人调用记录。`sh test.sh` 包含 12 项测试，实际启动 MCP 与 OpenAPI 供应方、网关和并发客户端，核对了分页、请求头、路径编码、SSE、失败不重复调用和团队限额。示例的本机服务不消耗外部账户额度。商业供应方账户、托管目录、真实付款、团队 SSO 以及托管 CLI 和技能商店需要单独建设。
