# Screen Workshop · 九个 Stitch 技能

先把一张界面的意图变成可以检查的请求，再通过 Google Stitch MCP 取回结果。导出的 HTML 可以离线审核，还能对照两个版本，发现重要按钮和颜色变量的变化。灵感来自 [Stitch Skills](https://github.com/google-labs-code/stitch-skills)，九个技能和脚本均独立编写。

| 技能 | 交付物 |
| --- | --- |
| [stitch-brief](skills/stitch-brief/SKILL.md) | 带有目标、状态、主动作和设备类型的单屏请求 |
| [stitch-roundtrip](skills/stitch-roundtrip/SKILL.md) | 工具列表、MCP 调用结果、可提取的嵌入资源 |
| [stitch-review](skills/stitch-review/SKILL.md) | 标题、控件文案、颜色、CSS 变量和检查清单 |
| [stitch-variants](skills/stitch-variants/SKILL.md) | 同一目标下两版页面的结构和样式差异 |
| [stitch-site](skills/stitch-site/SKILL.md) | 多页 SITE.md、跳转检查、生成请求、上传与回读计划 |
| [stitch-system](skills/stitch-system/SKILL.md) | 源码里的 DESIGN.md、CSS 变量和冲突来源 |
| [stitch-capture](skills/stitch-capture/SKILL.md) | 从本机运行的前端取得静态 HTML |
| [stitch-components](skills/stitch-components/SKILL.md) | Web 与原生组件工厂、动作索引和屏幕数据 |
| [stitch-walkthrough](skills/stitch-walkthrough/SKILL.md) | 按规定页面顺序录制的竖屏 MP4 |

## 离线试用

简报与文档脚本只需要 Python 3.11 以上。完整流程还需要 Node 24、Google Chrome 和含 libx264 的 FFmpeg / ffprobe。下面的示例无需连接 Stitch。

```sh
npm ci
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

## 从前端到组件和导览

先运行 `npm ci`，并准备一个空的 `work` 目录。第一步会运行本地页面，后面的组件转换和录制只接受自包含的 HTML。只对可信、脱敏的页面执行快照。

```sh
mkdir -p work
node skills/stitch-capture/scripts/capture.mjs examples/second.html work/snapshot.html
python3 skills/stitch-system/scripts/system.py examples work/theme
python3 skills/stitch-site/scripts/site.py examples/site.json work/plan --screens examples --design work/theme/DESIGN.md
node skills/stitch-components/scripts/build.mjs work/components examples/first.html examples/second.html
node skills/stitch-walkthrough/scripts/video.mjs work/tour.mp4 examples/first.html examples/second.html
```

- `work/theme/DESIGN.md` 记录重复使用的值和差异来源。`--paper` 一致，会被写入 tokens.css。`--route` 在两页取值不同，先留给人工确认。
- [站点配置](examples/site.json) 按页面关系生成 SITE.md，发现链接指向未知页面、入口不可达时会报错。`generate.json` 用于创建或改动设计，`upload.json` 用于上传现有 HTML、设计约定并读回画布。两者是不同的操作清单。
- `work/components` 包含纯数据、React 组件工厂和动作编号。Web 端可以传入现有控件映射，原生端通过 `createNative(React, Native)` 接入 View、Text、Pressable 等。两个平台都用 `onAction(page, id, value)` 交回业务事件。
- `work/tour.mp4` 由 Chrome 和 FFmpeg 在本机制作，时长为每页两秒。需要复现动态页面时先保存静态副本。

```js
import React from 'react';
import { createWeb } from './work/components/components.mjs';
const Screen = createWeb(React);
export default function Preview() {
  return React.createElement(Screen, { page: 1, onAction: (page, id) => console.log(page, id) });
}
```

## 执行已确认的 V2 批次

将简报中的项目号改成自己项目的 ID，重新生成并检查清单。`upload.json` 包含实际文件内容。`batch` 会逐项调用远端服务，可能写入设计或消耗额度，仅在确认后执行。每次结果单独落盘，出错时停止。请先看已有结果和远端画布，再决定哪些剩余操作需要执行。不要重复添加已有的设计系统节点。

```sh
python3 skills/stitch-roundtrip/scripts/stitch.py --api v2 batch work/plan/upload.json work/responses
```

## 本轮对照与验证

对照 [2026-12-22 的上游技能集合](https://github.com/google-labs-code/stitch-skills/blob/5f0a59a4b58fd4e1eac60b95447bfb8005412902/README.md)，补了规划、源码提取、设计系统、多页面生成和导入、组件与视频输出。`sh test.sh` 的 12 项测试均使用本地数据。覆盖实际 Chrome 前端快照、React 服务端渲染、原生组件映射与动作回调、MP4 输出、批次中断和回环 MCP。原生适配器用替身组件验证，尚未上真机。线上生成与写入需要自己的 Stitch 项目和授权。组件覆盖常见控件及静态样式，复杂交互、图表、第三方设计系统和应用数据请求需要接入宿主工程。录制使用 FFmpeg。
