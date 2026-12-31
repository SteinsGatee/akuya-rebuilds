# Screen Workshop · 四个 Stitch 技能

先把一张界面的意图变成可以检查的请求，再通过 Google Stitch MCP 取回结果。导出的 HTML 可以离线审核，还能对照两个版本，发现重要按钮和颜色变量的变化。灵感来自 [Stitch Skills](https://github.com/google-labs-code/stitch-skills)，四个技能和脚本均独立编写。

| 技能 | 交付物 |
| --- | --- |
| [stitch-brief](skills/stitch-brief/SKILL.md) | 带有目标、状态、主动作和设备类型的单屏请求 |
| [stitch-roundtrip](skills/stitch-roundtrip/SKILL.md) | 工具列表、MCP 调用结果、可提取的嵌入资源 |
| [stitch-review](skills/stitch-review/SKILL.md) | 标题、控件文案、颜色、CSS 变量和检查清单 |
| [stitch-variants](skills/stitch-variants/SKILL.md) | 同一目标下两版页面的结构和样式差异 |

## 离线试用

只需要 Python 3.11 以上。下面的命令只在本机运行，无需连接 Stitch。

```sh
mkdir -p work
python3 skills/stitch-brief/scripts/plan.py examples/brief.json > work/request.json
python3 skills/stitch-review/scripts/audit.py examples/first.html > work/first.json
python3 skills/stitch-review/scripts/audit.py examples/second.html > work/second.json
python3 skills/stitch-variants/scripts/compare.py work/first.json work/second.json
sh test.sh
```

第二份设计保留了“开启提醒”，补上移动端 viewport，并把 `--route` 由浅蓝改成深蓝。审核脚本只解析本地标记和内联样式。外部样式表、动态渲染和交互细节要在预览中另测。测试启动临时本机 HTTP 服务，验证 MCP 握手、会话 ID、工具分页、JSON 与 SSE 响应、资源写出和失败场景。

## 使用自己的 Stitch

按照 [Stitch MCP 设置](https://stitch.withgoogle.com/docs/mcp/setup/) 在本地环境设置 `STITCH_API_KEY`。命令默认连接 `https://stitch.googleapis.com/mcp`，与 [官方 SDK](https://github.com/google-labs-code/stitch-sdk) 的默认地址一致。指定版本时在子命令前写 `--api v1` 或 `--api v2`。

```sh
python3 skills/stitch-roundtrip/scripts/stitch.py tools
```

按工具列表确认项目和输入字段。复制 [简报](examples/brief.json)，把 `demo123` 换成自己的项目 ID。若服务器提供 `conversation_send_message`，把 `api` 改成 `v2`。先检查新生成的请求，确认需要生成及其额度开销后再调用。

```sh
python3 skills/stitch-brief/scripts/plan.py work/my-brief.json > work/request.json
python3 skills/stitch-roundtrip/scripts/stitch.py call work/request.json > work/result.json
python3 skills/stitch-roundtrip/scripts/stitch.py unpack work/result.json work/export
```

`call` 也可读取自己写的 `{"name":"工具名","arguments":{}}`。脚本先核对工具是否存在和必填项，复杂约束由服务端验证。`unpack` 仅处理直接内嵌的 HTML、CSS、PNG、JPEG 和 WebP。生成响应若只含引用，先用 v2 的 `file_get` 读取画布节点所指的 HTML 路径，或用 v1 的 `download_file` 读取文件资源名，再对读回结果执行 `unpack`。保留原始响应，避免把带签名的资源地址提交到仓库。

把需要的技能目录整体复制到项目的 `.agents/skills/` 或 `.claude/skills/` 即可独立使用。本目录也带有 `.cursor-plugin/plugin.json`。如已连接官方 MCP，可以直接由 Agent 调用服务，并用本地脚本整理结果。
