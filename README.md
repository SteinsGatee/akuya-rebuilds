# Akuya Rebuilds · 20 个开源项目的独立实现

**[下载免安装体验包](https://github.com/SteinsGatee/akuya-rebuilds/raw/refs/heads/main/examples/try-it.zip)**　·　[英文说明](README.en.md)　·　[验证记录](docs/2026-12-31-周榜重写/验证.md)　·　[跨平台测试](https://github.com/SteinsGatee/akuya-rebuilds/actions/workflows/check.yml)

把[这期 GitHub 周榜](https://zhuanlan.zhihu.com/p/2113217036759455377)里的 20 个项目逐个拆开，重写各自的核心功能。每个目录有自己的源码、中文说明、示例和测试。表格第一列链接原项目，第二列打开这里的实现。

[![焰点里的 24 个像素动画样例](projects/13-pixelfx/examples/montage.png)](projects/13-pixelfx)

## 先试一个

解压体验包，用 Chrome 打开 HTML。四个工具和八个小游戏都能离线用。

| 打开 | 动手试 |
| --- | --- |
| `09-Arcade.html` | 选「森林迷宫」，点「应用改编」，试玩后导出一个能单独运行的网页。 |
| `13-PixelFX.html` | 搜「水母」，换一套颜色，导出带透明背景的 24 帧精灵图。 |
| `20-Lantern.html` | 点第二个镜头，改字幕和动作，保存当前帧。需要支持 WebGL 2 的浏览器。 |
| `04-Pitboard.html` | 按显卡筛选，点一行看六个阶段的进展。只有手动刷新会联网。 |
| `games/` | 直接打开任一款游戏。比如 `catch.html` 中拖动小船接星星、躲暗礁。 |

## 20 项对照表

| 周榜原项目 | 本仓库的实现 | 示例与入口 |
| --- | --- | --- |
| 01 [autoclip](https://github.com/zhouxiaoka/autoclip) | [拾光](projects/01-autoclip) 按画面、音量和字幕选高光，重排并剪出成片 | [6 秒样片](projects/01-autoclip/examples/reel.mp4) |
| 02 [unslop](https://github.com/heydamir/unslop) | [界面校样](projects/02-unslop) 定位页面溢出、低对比度等问题并实测候选 CSS | [手机修复前后](projects/02-unslop#先试一张待寄清单) |
| 03 [rust-anything](https://github.com/erkamyaman/rust-anything) | [Ferry](projects/03-rust-anything) 把五门语言的整数函数改写成 Rust，对照旧程序的结果 | [五个订单模块](projects/03-rust-anything/examples/trip.toml) |
| 04 [portwatch-vi](https://github.com/4lwayz/portwatch-vi) | [Pitboard](projects/04-portwatch-vi) 对比 GTA VI 移植研究的公开记录和评估时间 | [进度榜](projects/04-portwatch-vi/examples/board.png) |
| 05 [forma / Sculta](https://github.com/wrong-nebula/sculta) | [Cutplane](projects/05-forma) 分层建模、挖孔、检查网格并渲染，支持 MCP | [旋转查看 STL](projects/05-forma/examples/hub.stl) |
| 06 [crossdesk](https://github.com/kunkundi/crossdesk) | [同窗](projects/06-crossdesk) 由共享端确认会话，浏览器看屏幕、点鼠标或输入 | [练习桌面](projects/06-crossdesk/examples/practice.png) |
| 07 [llm.asm](https://github.com/alesha-pro/llm.asm) | [启动盘里的模型](projects/07-llm-asm) 用同一段 x86-64 汇编在 Linux 和裸机上续写短句 | [训练语料](projects/07-llm-asm/corpus.txt) |
| 08 [stitch-skills](https://github.com/google-labs-code/stitch-skills) | [Screen Workshop](projects/08-stitch-skills) 写简报、调用 Stitch MCP、检查页面并比较两版 | [四个技能](projects/08-stitch-skills/skills) |
| 09 [opengame](https://github.com/nexu-io/opengame) | [小游坊](projects/09-opengame) 改编 8 种原创玩法，合并 Agent 的改动，导出独立 HTML | [工作台预览](projects/09-opengame/examples/studio.png) |
| 10 [nvdriver](https://github.com/nvdriver/nvdriver) | [NV Probe](projects/10-nvdriver) 只读枚举 Linux 显卡，对比驱动和 PCIe 链路变化 | [两次采集](projects/10-nvdriver/examples) |
| 11 [plugins](https://github.com/cursor/plugins) | [Plugin Bench](projects/11-plugins) 创建 Cursor 插件骨架，检查清单、组件和本地市场 | [接口比较插件](projects/11-plugins/examples/contract-watch) |
| 12 [Reloc](https://github.com/Reukix/Reloc) | [RouteCast](projects/12-reloc) 回放 GPX，生成 NMEA 报文和测试定位，接入 Xcode | [回放界面](projects/12-reloc/examples/routecast.png) |
| 13 [pixelfx](https://github.com/patch-gg/pixelfx) | [焰点](projects/13-pixelfx) 预览、调色、镜像并导出 244 种像素特效 | [特效图库](projects/13-pixelfx/examples/gallery.png) |
| 14 [tailcat](https://github.com/tailscale/tailcat) | [Paperpipe](projects/14-tailcat) 用 Tailscale 的 WireGuard 数据通道在两端传字节流 | [双端示例](projects/14-tailcat#在本机试一次) |
| 15 [ego-lite](https://github.com/citrolabs/ego-lite) | [Tab Cabinet](projects/15-ego-lite) 在独立浏览器资料目录内，用命令行或 MCP 操作已授权页面 | [操作流程](projects/15-ego-lite/examples/flow.json) |
| 16 [xnulinux](https://github.com/AFK-surf/xnulinux) | [Darwin 调用实验](projects/16-xnulinux) 在 Linux 模块里处理部分 Darwin 调用和 Mach 消息 | [跨项目测试程序](projects/16-xnulinux/parcel.S) |
| 17 [WSM](https://github.com/mxhm11cr/WSM) | [Window Seat](projects/17-wsm) 在 Windows 打开小型 ARM64 Mac 程序和受支持的应用包 | [Mac 程序样例](projects/17-wsm/examples) |
| 18 [treg](https://github.com/superdesigndev/treg) | [Relay Desk](projects/18-treg) 用 REST 和 MCP 分发工具、校验权限并记录用量 | [运费演示](projects/18-treg/demo.py) |
| 19 [DeepInfer](https://github.com/deepseek-ai/DeepInfer) | [Pocket Infer](projects/19-deepinfer) 用 CPU 进行合批、压缩缓存和流式推理，自带小模型 | [训练集与留出样本](projects/19-deepinfer/mini/eval.json) |
| 20 [claude-animated-shorts](https://github.com/mromidev/claude-animated-shorts) | [灯岛](projects/20-claude-animated-shorts) 编辑三维故事分镜，渲染竖屏短片 | [《借一颗星》](projects/20-claude-animated-shorts/examples/lighthouse.mp4) |

## 看得见的输出

| [按尺寸生成带沉孔的法兰](projects/05-forma/examples/hub.json) | [自动剪出点火和流星雨](projects/01-autoclip/examples/timeline.json) |
| --- | --- |
| [![法兰渲染图](projects/05-forma/examples/hub.png)](projects/05-forma/examples/hub.stl) | [![两段高光](projects/01-autoclip/examples/frames.png)](projects/01-autoclip/examples/reel.mp4) |

[![借一颗星的六个镜头](projects/20-claude-animated-shorts/examples/storyboard.png)](projects/20-claude-animated-shorts/examples/lighthouse.mp4)

## 只下载一个项目

下面以第 13 项为例。把最后一行的路径换成上表的实现目录，就能只取自己要读的部分。

```sh
git clone --filter=blob:none --sparse https://github.com/SteinsGatee/akuya-rebuilds.git
cd akuya-rebuilds
git sparse-checkout set projects/13-pixelfx
```

进入对应目录，按 README 安装依赖，执行 `sh test.sh`。也可在 [Actions](https://github.com/SteinsGatee/akuya-rebuilds/actions/workflows/check.yml) 查看不同系统上的实际结果。

硬件和大模型项目以可重现实验为范围。显卡探针负责诊断，位置模拟面向测试应用。内核与兼容层只支持列明的接口，推理示例使用小模型。具体范围、依赖和[验证方法](docs/2026-12-31-周榜重写/验证.md)均可逐项核对。原项目名用于注明来源，第三方依赖、组件和内核文件沿用各自的许可。
