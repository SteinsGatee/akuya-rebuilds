# Screen Workshop · 16 个 Stitch 工作流

从一张 HTML 和一份 JSON 数据开始，生成能直接运行的数据面板。也可以导入多张设计稿，生成带导航的网站，在真实浏览器里逐页核对按钮。所有示例都可以在本机完成。

![到站提醒示例数据面板](examples/demo/overview.png)

[手机效果](examples/demo/mobile.png) · [修复导航后的第二屏](examples/demo/return.png) · [4 秒 Remotion 导览](examples/demo/route-tour.mp4)

## 先跑数据面板

需要 Node 24、Python 3.11 以上、Google Chrome、带 libx264 的 FFmpeg 和 ffprobe。命令均从本目录运行，首次安装 npm 依赖需要联网。下面只读本机示例，不需要 Stitch 账号。

```sh
npm ci
mkdir -p work
node skills/stitch-dashboard/scripts/dashboard.mjs examples/second.html examples/records.json work/desk
npm run dev --prefix work/desk
```

打开终端里的本机地址。选「2 号线」只看五个站点，点「提醒次数」排序，搜索「东门」，然后导出 CSV。点「详情」查看完整记录，用 Escape 关闭。「查看设计」显示导入的原屏幕。按 Ctrl+C 停止预览。

- [数据文件](examples/records.json) 里的 12 行是假设的通勤提醒。`fields` 定义列，`group` 和 `measure` 选择分组和数值列。修改生成目录中的 `public/data.json` 后，点击「更新数据」。查询失败会保留上次内容，空数据会显示补充步骤。
- 页面用 React 与 Vite 构建，TanStack Query 管理加载和更新，TanStack Table 处理筛选、排序和翻页。窄屏只列关键字段，展开详情可以看到所有字段。动效使用 GSAP、Lenis 和适配的 React Bits CountUp，支持键盘、触控和减少动态效果。
- 生成工程包含自己的 package.json。放在 `work` 中可以复用上层依赖。移到独立位置后运行 `npm install` 和 `npm run build`。上面命令的最后还可附加主题 tokens.json，让已有主色优先于页面里推断出的强调色。
- 可选的公开链只读模式仅在配置了 `VITE_READ_RPC`、`VITE_READ_ADDRESS` 后启用。它读取区块号，再按同一个区块查询公开地址余额，保留整数精度。前端变量是公开的，不要填写密钥、私钥或签名信息。测试使用临时本机节点。

## 对照原版的 16 个入口

依据 [Stitch Skills 的 2026-12-22 版本](https://github.com/google-labs-code/stitch-skills/blob/5f0a59a4b58fd4e1eac60b95447bfb8005412902/README.md)，按其设计、构建和辅助工作流逐项整理。实现与示例独立编写，命令和目录以本项目为准。

| 原版工作流 | 本地技能 | 程序和可检查的结果 |
| --- | --- | --- |
| code-to-design | [stitch-sync](skills/stitch-sync/SKILL.md) | [sync.mjs](skills/stitch-sync/scripts/sync.mjs) 从本机预览冻结页面，生成主题和上传清单，按远端文件路径逐项核对回读 |
| generate-design | [stitch-variants](skills/stitch-variants/SKILL.md) | [request.py](skills/stitch-variants/scripts/request.py) 生成 V1/V2 定向修改或变体请求，[compare.py](skills/stitch-variants/scripts/compare.py) 比较按钮、标题和配色。新屏幕从简报开始 |
| manage-design-system | [stitch-theme](skills/stitch-theme/SKILL.md) | [theme.py](skills/stitch-theme/scripts/theme.py) 写本地主题副本、设计文档与指定画布节点同步计划 |
| extract-design-md | [stitch-system](skills/stitch-system/SKILL.md) | [system.py](skills/stitch-system/scripts/system.py) 读取 CSS、HTML 和组件源码，提取变量、字体与冲突来源 |
| extract-static-html | [stitch-capture](skills/stitch-capture/SKILL.md) | [capture.mjs](skills/stitch-capture/scripts/capture.mjs) 读取前端渲染结果，写出静态 HTML 和可内嵌图片 |
| upload-to-stitch | [stitch-roundtrip](skills/stitch-roundtrip/SKILL.md) | [asset.py](skills/stitch-roundtrip/scripts/asset.py) 准备图片或文档，另有 [MCP 客户端](skills/stitch-roundtrip/scripts/stitch.py) 支持分页、批次、JSON、SSE 与资源提取 |
| react-components | [stitch-components](skills/stitch-components/SKILL.md) | [build.mjs](skills/stitch-components/scripts/build.mjs) 输出 React 组件工厂、动作编号和屏幕数据 |
| react-native | [stitch-native](skills/stitch-native/SKILL.md) | [native.mjs](skills/stitch-native/scripts/native.mjs) 输出 App.jsx、原生控件、返回栈、Android 返回键处理与宿主回调 |
| remotion | [stitch-walkthrough](skills/stitch-walkthrough/SKILL.md) | [remotion.mjs](skills/stitch-walkthrough/scripts/remotion.mjs) 输出可编辑的 React 镜头、Remotion Player、静音 H.264 |
| shadcn-ui | [stitch-shadcn](skills/stitch-shadcn/SKILL.md) | [kit.mjs](skills/stitch-shadcn/scripts/kit.mjs) 生成 components.json、Tailwind 4 主题、注册表、Radix 弹窗和数据表 |
| react-vite-dashboard | [stitch-dashboard](skills/stitch-dashboard/SKILL.md) | [dashboard.mjs](skills/stitch-dashboard/scripts/dashboard.mjs) 将静态设计与真实运行的数据查询接起来 |
| design-md | [stitch-design](skills/stitch-design/SKILL.md) | [design.py](skills/stitch-design/scripts/design.py) 按目标和屏幕样式确定语义配色，计算对比度，写出 DESIGN.md |
| enhance-prompt | [stitch-brief](skills/stitch-brief/SKILL.md) | [plan.py](skills/stitch-brief/scripts/plan.py) 将用户、任务、设备、状态与主操作组织为单屏请求 |
| site-md | [stitch-site](skills/stitch-site/SKILL.md) | [site.py](skills/stitch-site/scripts/site.py) 检查有向页面图、断链和不可达节点，生成 SITE.md |
| stitch-loop | [stitch-loop](skills/stitch-loop/SKILL.md) | [loop.mjs](skills/stitch-loop/scripts/loop.mjs) 构建多页应用，实际导航、修复、重新验证并保留逐轮截图 |
| taste-design | [stitch-review](skills/stitch-review/SKILL.md) | [audit.py](skills/stitch-review/scripts/audit.py) 静态检查标签，[quality.mjs](skills/stitch-review/scripts/quality.mjs) 在两个视口测量对比度、控件大小、字号和动态偏好 |

技能之间会复用脚本。建议保留本目录和全部 skills 子目录，作为一个含 `.cursor-plugin/plugin.json` 的插件使用。单独复制会影响依赖同级技能或工程依赖的命令。

## 从简报到多页应用

以下示例使用不同的新目录，已有输出会保留。先看 [站点简报](examples/site.json) 中的入口、按钮和目标。`--draft` 从简报生成本地结构稿，传入页面目录则使用同名 HTML。生成网页不会自动提供登录或后端业务。

```sh
python3 skills/stitch-brief/scripts/plan.py examples/brief.json > work/request.json
python3 skills/stitch-variants/scripts/request.py examples/variant.json > work/variants.json
python3 skills/stitch-site/scripts/site.py examples/site.json work/plan --screens examples
node skills/stitch-loop/scripts/loop.mjs examples/site.json examples work/site
node skills/stitch-loop/scripts/loop.mjs examples/site.json --draft work/draft
npm run dev --prefix work/site
```

示例第二页缺少「更换站点」。首轮会把缺口写入 `work/site/checks/validation.json`，再按简报补上入口。第二轮要在 390 像素触屏和 1280 像素键盘两种环境分别从第一页走到第二页，再返回。检查也覆盖一级标题与溢出。程序只修改生成工程，无法确定的动作会停止并提示核对。

## 设计约定、组件和视频

```sh
node skills/stitch-capture/scripts/capture.mjs examples/second.html work/snapshot.html
python3 skills/stitch-system/scripts/system.py examples work/source-tokens
python3 skills/stitch-design/scripts/design.py work/source-tokens/tokens.json examples/site.json work/theme
python3 skills/stitch-theme/scripts/theme.py examples/site.json work/theme examples work/themed
python3 skills/stitch-review/scripts/audit.py examples/first.html > work/first.json
python3 skills/stitch-review/scripts/audit.py examples/second.html > work/second.json
python3 skills/stitch-variants/scripts/compare.py work/first.json work/second.json
node skills/stitch-review/scripts/quality.mjs examples/second.html
node skills/stitch-shadcn/scripts/kit.mjs work/table
node skills/stitch-components/scripts/build.mjs work/components examples/first.html examples/second.html
node skills/stitch-native/scripts/native.mjs examples/site.json examples work/native
node skills/stitch-walkthrough/scripts/remotion.mjs work/film --mp4 work/film.mp4 examples/first.html examples/second.html
```

- `--paper` 在两个源屏幕里相同，`--route` 取值不同。系统提取器会保留冲突来源，语义主题另外挑选正文和按钮色。`theme.py` 默认只更新现有设计文件。首次添加设计系统画布节点时才用 `--create`。远端应用需要在清单中指定已有的 canvasNodeId。
- `work/table/public/r/records-table.json` 是含源码的 [shadcn 注册表条目](https://ui.shadcn.com/docs/registry/registry-item-json)。检查宿主的别名、主题、Radix 依赖和同名文件后再集成。组件为本地实现，打包过程中无需调用第三方注册表。
- `work/components/components.mjs` 导出 `createWeb(React, controls)` 和 `createNative(React, Native)`。可通过 `onAction(page, id, value)` 接收事件。`work/native/App.jsx` 需放入已有 React Native 工程。跨平台布局、复杂图表与原生行为需在目标设备复核。
- `work/film/src/Film.jsx` 是 [Remotion](https://www.remotion.dev/docs/player/player) 镜头。可在工程里切换画面、调节动作。`--mp4` 通过 Chrome 逐帧读取 Player，由 FFmpeg 编码。两张示例图共 4 秒、96 帧。另有 `node skills/stitch-walkthrough/scripts/video.mjs work/tour.mp4 examples/first.html examples/second.html` 直接输出预览。

## 可选的真实 Stitch 项目

通过 [官方设置说明](https://stitch.withgoogle.com/docs/mcp/setup/) 配置环境变量 `STITCH_API_KEY`。默认使用 `https://stitch.googleapis.com/mcp`。需要版本端点时在子命令前指定 `--api v1` 或 `--api v2`。先读取 tools 核对工具结构、项目和节点。把 [站点简报](examples/site.json) 中的示例 ID 换成自己确认的项目。

```sh
node skills/stitch-sync/scripts/sync.mjs prepare examples/site.json examples work/transfer
python3 skills/stitch-roundtrip/scripts/asset.py plan demo123 examples/demo/mobile.png > work/image.json
```

这些命令只生成计划。capture 会实际执行可信本机页面的脚本。快照会尽量移除脚本、表单值和嵌入页面，正文、图片和源码仍可能含有私有内容。先检查 captures.json、待传文件和目标。下面是远端操作示例，`call`、`batch` 和 `send` 可以改动项目或消耗额度，按任务选择命令，避免重复发送。

```sh
python3 skills/stitch-roundtrip/scripts/stitch.py --api v2 tools
python3 skills/stitch-roundtrip/scripts/stitch.py --api v2 batch work/transfer/plan/upload.json work/responses
node skills/stitch-sync/scripts/sync.mjs verify work/transfer/plan/upload.json work/responses/result-08.json
```

示例的两屏加设计文档会生成 8 个请求，其中最后一个读回文件。批次按顺序执行，逐个结果写盘，遇错停止。页数变化时选择实际的 file_get 响应。`verify` 逐个报告 matched、changed、missing。文件被服务端重写时需要人工对照。`stitch.py unpack result.json export` 提取内嵌 HTML、CSS 和图片。若只返回引用，先通过当前服务的文件读取工具获取内容。图片另可把实际项目号传给 `asset.py plan`，确认后用 `asset.py send work/image.json` 提交。

## 测试

`sh test.sh` 运行 12 项 Python 协议和设计规则检查、3 项网页与视频流水线检查以及 8 项完整工作流检查。覆盖真实 Chrome 操作、React 服务端渲染、打包的原生入口、只读节点请求、本机 MCP、主题与上传计划、变体、过期或缺失的回读、双尺寸跳转和视频帧数。`CAPTURE=1 sh test.sh` 会更新桌面和手机面板截图。

真实 Google 项目的写入、云端生成质量和 React Native 真机交互需要对应账号与设备。验证只用本地服务和样本。要复查与第 11 个项目的联动，可从本目录运行 `node ../11-plugins/bench.mjs check .`，确认发现全部 16 个技能。
