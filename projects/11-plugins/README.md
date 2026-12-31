# Plugin Bench · Cursor 插件工作台

从一个空目录搭建自己的插件，检查组件发现、清单和配置，再把多个插件放进本地市场。独立实现，格式参考 [Cursor 插件参考](https://cursor.com/docs/plugins/building)、[官方插件集合](https://github.com/cursor/plugins) 与 [Agent Skills 规范](https://agentskills.io/specification)。

## 先跑现成插件

安装 Node.js 24，进入本目录。

```sh
npm ci
node bench.mjs market examples
node bench.mjs check examples/contract-watch --json
sh test.sh
```

[contract-watch](examples/contract-watch) 是一个可以单独交给编辑器的插件。清单、技能、命令、规则和示例输入都在里面。加载后，向 `/review-payload` 提供新旧两份 JSON 样本路径，助手会定位字段变化及调用方。也可以直接运行同一份脚本。

```sh
cd examples/contract-watch
node skills/compare-payloads/scripts/diff.mjs fixtures/old.json fixtures/new.json
```

示例中 `$.cursor` 消失，`$.items[].quantity` 从数值变为字符串，`$.items[].unit` 出现。脚本会用退出码 1 报告这些变化，未变化时返回 0，输入错误返回 2。只比较出现过的路径和类型，无法由一对样本推断字段是否必填。

## 从零写一个插件

在本项目根目录运行以下命令。`init` 要求新目录名为短横线连接的小写单词，拒绝覆盖已有目录。

```sh
node bench.mjs init invoice-review "比较新旧账单字段，找出受影响的导入步骤"
node bench.mjs check invoice-review
```

修改 `invoice-review/skills/invoice-review/SKILL.md`，写下实际步骤与验收方法。按需添加其他组件，再运行检查。

| 入口或字段 | 默认位置 | 检查内容 |
| --- | --- | --- |
| 清单 | `.cursor-plugin/plugin.json` | 名称、版本、作者、关键词、变量、相对路径 |
| skills | `skills/*/SKILL.md` | YAML、名称与目录一致、描述、正文 |
| rules | `rules/` | 规则头部、布尔值、文件模式 |
| commands、agents | `commands/`、`agents/` | Markdown 内容、同类组件重名、Agent 头部 |
| hooks | `hooks/hooks.json` | 事件及命令数组 |
| mcpServers | `mcp.json` | 本地命令或 HTTP(S) 地址、头与环境变量、常见明文凭据 |
| 市场 | `.cursor-plugin/marketplace.json` | owner、插件标识、来源路径、逐插件检查 |

清单的显式组件路径覆盖默认发现。市场支持本地相对路径、`source.path` 和 `metadata.pluginRoot`。`--json` 适合交给 CI，退出码 1 表示找到配置问题，2 表示无法执行命令。检查器只读清单和文本，不启动钩子或服务。它不能替代编辑器的加载测试、完整 JSON Schema 检查或凭据扫描。

## 组装市场、审核新插件、打包

[本地市场](examples) 现在有三个独立插件。除了字段对照，[release-digest](examples/release-digest) 用 Git 的真实文件差异与提交主题整理发布说明素材，[workspace-check](examples/workspace-check) 检查启动与测试入口。另有一个只用固定 HTTPS 地址的[技术文档检索插件](partners/learn-reference)，接入 [Microsoft Learn MCP](https://learn.microsoft.com/en-us/training/support/mcp)。检查、暂存与解包不执行插件脚本，也不连接 MCP 服务。

```sh
node bench.mjs stage examples partners/learn-reference market-next
node bench.mjs review examples market-next --json
node bench.mjs pack market-next team-plugins.zip
node bench.mjs unpack team-plugins.zip market-recovered
node bench.mjs market market-recovered
```

1. `stage` 将新插件置入市场副本的 `third_party/<名称>`，增补插件清单与说明表。旧目录保持原样。只接受尚不存在的输出路径。
2. `review` 只把单个纯远程插件的增量标为 `eligible`，逐一核对旧文件与权限、市场说明、README 新行、文件白名单和固定 HTTPS 地址。带脚本、变量、内联服务、执行权限或本地命令的变更交给人复核。`manual` 返回 1。此结果仅用于本地筛选，不能代替平台检查或合并审批。
3. `pack` 可以处理单个插件或整个市场。它会拒绝目录中的符号链接、常见密钥文件与超过 64 MiB 的发布内容。`unpack` 只写入新目录，先核对解压路径，再对恢复的清单和组件重新校验，失败时清除临时目录。解包后脚本没有执行权限，需要通过对应解释器调用。请在发布前审阅实际内容。
4. 在含有两个提交的项目中，可用 `node examples/release-digest/skills/release-digest/scripts/changes.mjs <仓库目录> HEAD~1 HEAD` 查看分模块变更。用 `node examples/workspace-check/skills/check-entrypoints/scripts/check.mjs .` 试查本项目的测试入口。

## 本轮对照与验证

对照 [2026-12-31 的官方插件集合及入库规则](https://github.com/cursor/plugins/blob/6806285baa693aa11896f68bdb1b9d12d54ff779/README.md)，本轮补充了多插件市场、独立插件、受约束的第三方入库检查与 ZIP 交付。`sh test.sh` 创建临时 Git 历史，检查改名和带空格文件名，实测四个插件打包、恢复、重新校验和恢复后的脚本，并验证篡改、危险路径及本地命令会被拦下。官方全部第三方服务、线上市场发布与自动合并不在这套本地工具中。
