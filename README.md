# Akuya Rebuilds · 20 个开源项目的独立实现

**[下载离线体验包](https://github.com/SteinsGatee/akuya-rebuilds/raw/refs/heads/main/examples/try-it.zip)**　·　[逐项对照原版](docs/2026-12-31-原版功能对照/README.md)　·　[硬件实测与待验项](docs/2026-12-31-原版功能对照/硬件验收.md)　·　[测试步骤](docs/2026-12-31-周榜重写/验证.md)　·　[English](README.en.md)

从[这期 GitHub 周榜](https://zhuanlan.zhihu.com/p/2113217036759455377)挑出的 20 个项目，每项都有源码、中文说明、示例和测试。可以直接玩一关三维飞行、给零件开孔，或查看启动盘怎样连续运行一个 15 亿参数模型。

[![四条真实三维航线，点击查看六秒实录](projects/09-opengame/examples/flight.png)](projects/09-opengame/examples/flight.mp4)

## 解压就能试

用近期的 Chrome 打开体验包里的 HTML。5 个工作台和 100 个独立游戏都支持离线使用。建模、三维飞行和动画需要 WebGL 2。视频导出还取决于本机编码器。

| 文件 | 动手试 |
| --- | --- |
| `games/channel.html` | 看下一个门的方向，点六个位置或用方向键改变航道和高度。其他关卡可从 `game-list.csv` 查找。 |
| `09-Arcade.html` | 在「100 个开局」中选「云顶快线」，改机身、航线和光照，再导出可以独立玩的 HTML。 |
| `05-Cutplane.html` | 改法兰长度、点模型开圆孔，查看体积，撤销再导出 STL、GLB 或 3MF。 |
| `13-PixelFX.html` | 选「编排动作与图层」，调整命中帧和手部特效，导出透明图集或 GIF。 |
| `20-Lantern.html` | 从剧本生成分镜，改对白、角色和镜头，保存一张静帧或渲染视频。 |
| `04-Pitboard.html` | 按显卡筛选项目，比较 18 期公开记录。离线包只有主动刷新才联网。 |

## 20 项对照表

第一列是原项目，第二列打开独立实现。第三列可以直接看示例、拿到脚本或读测试结果。

| 周榜原项目 | 这里实现的功能 | 示例 |
| --- | --- | --- |
| 01 [autoclip](https://github.com/zhouxiaoka/autoclip) | [拾光](projects/01-autoclip) 按画面、声音、字幕和参考图剪辑，做双语字幕与发布排期 | [竖屏短片](projects/01-autoclip/examples/portrait.mp4) |
| 02 [unslop](https://github.com/heydamir/unslop) | [界面校样](projects/02-unslop) 找出手机和桌面布局问题，分步尝试 CSS 并复测 | [修复录像](projects/02-unslop/examples/story.mp4) |
| 03 [rust-anything](https://github.com/erkamyaman/rust-anything) | [Ferry](projects/03-rust-anything) 对照 12 门语言的整数函数，接入 Rust 模块并随时切回 | [24,851 个标准库用例](projects/03-rust-anything/examples/stdlib) |
| 04 [portwatch-vi](https://github.com/4lwayz/portwatch-vi) | [Pitboard](projects/04-portwatch-vi) 按证据比较移植进度，查看历史、候选、关注清单和 RSS | [历史走势](projects/04-portwatch-vi/examples/history.png) |
| 05 [forma / Sculta](https://github.com/wrong-nebula/sculta) | [Cutplane](projects/05-forma) 浏览器编辑零件，本机做曲面、装配、STEP、绘图和格式转换 | [探测车](projects/05-forma/examples/rover.glb) · [台灯](projects/05-forma/examples/lamplight.glb) |
| 06 [crossdesk](https://github.com/kunkundi/crossdesk) | [同窗](projects/06-crossdesk) 经共享端批准，看屏、切屏、收发文件，也能分组查看和用终端操作 | [分组收件](projects/06-crossdesk/examples/delivery.png) |
| 07 [llm.asm](https://github.com/alesha-pro/llm.asm) | [启动盘里的模型](projects/07-llm-asm) 在桌面和 QEMU 中读取真实 GGUF，用 Multiboot 和 UEFI 启动并连续推理 | [启动程序](projects/07-llm-asm/bare) |
| 08 [stitch-skills](https://github.com/google-labs-code/stitch-skills) | [Screen Workshop](projects/08-stitch-skills) 16 个技能，覆盖设计系统、跨页检查、React、移动组件与视频 | [数据面板](projects/08-stitch-skills/examples/demo/overview.png) |
| 09 [opengame](https://github.com/nexu-io/opengame) | [小游坊](projects/09-opengame) 改编 25 种原创玩法和 100 个开局，合并提案、模拟通关和导出预告 | [三维航线编辑器](projects/09-opengame/examples/flight-editor.png) |
| 10 [nvdriver](https://github.com/nvdriver/nvdriver) | [NV Probe](projects/10-nvdriver) 诊断 PCIe，测试 Linux 内存队列，在 CPU 和 Apple GPU 执行 PTX 子集 | [矩阵乘法](projects/10-nvdriver/examples/matrix.ptx) |
| 11 [plugins](https://github.com/cursor/plugins) | [Plugin Bench](projects/11-plugins) 创建、审核、打包和恢复 Cursor 插件及本地市场 | [插件示例](projects/11-plugins/examples) |
| 12 [Reloc](https://github.com/Reukix/Reloc) | [RouteCast](projects/12-reloc) 在自有 App 规划、摇杆移动与回放路线，导出 GPX 和 NMEA | [回放界面](projects/12-reloc/examples/routecast.png) |
| 13 [pixelfx](https://github.com/patch-gg/pixelfx) | [焰点](projects/13-pixelfx) 调色和编排 244 个原创像素特效、12 套动作，支持关节绑定和命中停顿 | [双月斩](projects/13-pixelfx/examples/combo.gif) |
| 14 [tailcat](https://github.com/tailscale/tailcat) | [Paperpipe](projects/14-tailcat) 用二维码配对、双向收发文件、聊天与测速，支持 DERP 切到 UDP | [Go 调用示例](projects/14-tailcat/pipe/example_test.go) |
| 15 [ego-lite](https://github.com/citrolabs/ego-lite) | [Tab Cabinet](projects/15-ego-lite) 用脚本或 MCP 操作隔离的 Chrome 会话、多个标签和嵌套页面 | [收据脚本](projects/15-ego-lite/examples/receipt.mjs) |
| 16 [xnulinux](https://github.com/AFK-surf/xnulinux) | [Darwin 调用实验](projects/16-xnulinux) 在 Linux 模块里处理 Mach 消息、虚拟内存、文件和进程通知 | [客户程序](projects/16-xnulinux/parcel.S) |
| 17 [WSM](https://github.com/mxhm11cr/WSM) | [Window Seat](projects/17-wsm) 打开受支持的 ARM64 Mac 程序，或通过授权 SSH 连接单个应用窗口 | [便签程序](projects/17-wsm/examples/DeskNote.m) |
| 18 [treg](https://github.com/superdesigndev/treg) | [Relay Desk](projects/18-treg) 汇集 MCP 和 OpenAPI 工具，按权限安装团队技能、审计本机命令 | [团队装箱演示](projects/18-treg/team_demo.py) |
| 19 [DeepInfer](https://github.com/deepseek-ai/DeepInfer) | [Pocket Infer](projects/19-deepinfer) 跑 1.5B 大模型和 V4.1 的完整视觉编码器，支持流式与受限输出 | [真实权重核对](projects/19-deepinfer/verify_r1.py) |
| 20 [claude-animated-shorts](https://github.com/mromidev/claude-animated-shorts) | [灯岛](projects/20-claude-animated-shorts) 从剧本编排角色和镜头，加入拟音与旁白，输出字幕和竖屏成片 | [《春天的回执》](projects/20-claude-animated-shorts/examples/spring.mp4) |

## 从源码看到成品

| [台灯建模脚本](projects/05-forma/examples/lamplight.sculta) | [像素特效编排](projects/13-pixelfx/examples/composer.png) |
| --- | --- |
| [![带内凹托盘和扭转灯臂的台灯](projects/05-forma/examples/lamplight.png)](projects/05-forma/examples/lamplight.glb) | [![24 个原创像素动画样例](projects/13-pixelfx/examples/montage.png)](projects/13-pixelfx) |

[![《春天的回执》14 个镜头](projects/20-claude-animated-shorts/examples/spring.jpg)](projects/20-claude-animated-shorts/examples/spring.mp4)

[剧本文本](projects/20-claude-animated-shorts/examples/spring.txt)　·　[分镜工程](projects/20-claude-animated-shorts/examples/spring.json)　·　[56 秒成片](projects/20-claude-animated-shorts/examples/spring.mp4)　·　[另一部短片《借一颗星》](projects/20-claude-animated-shorts/examples/lighthouse.mp4)

## 只取一个项目

把下面的第 13 项换成上表的目录即可。需要联动时，按子项目说明一起取出相关目录。

```sh
git clone --filter=blob:none --sparse https://github.com/SteinsGatee/akuya-rebuilds.git
cd akuya-rebuilds
git sparse-checkout set projects/13-pixelfx
cd projects/13-pixelfx
npm ci
sh test.sh
```

各项先按目录里的 README 安装依赖，测试入口统一为 `sh test.sh`。[跨平台执行记录](https://github.com/SteinsGatee/akuya-rebuilds/actions/workflows/check.yml)与[本机专用检查](docs/2026-12-31-原版功能对照/硬件验收.md)分开列出。系统兼容层、驱动与模型只支持对应说明中列出的路径。原项目名用于注明来源，第三方依赖、组件与内核文件各自的许可继续适用。
