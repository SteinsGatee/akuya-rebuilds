# 20 个项目逐项对照

[回到首页](../../README.md) · [验收环境和硬件清单](硬件验收.md) · [复现测试](../2026-12-31-周榜重写/验证.md) · [GitHub Actions](https://github.com/SteinsGatee/akuya-rebuilds/actions/workflows/check.yml)

第一列指向对照时的原版说明，版本已固定。第二列是本仓库提供的入口和操作。最后一列说明仍有差别的地方。原版或外部服务后续可能变化。

## 创作、设计与内容

| 参考版本 | 本仓库里可以做什么 | 实际检查与差异 |
| --- | --- | --- |
| [01 autoclip](https://github.com/zhouxiaoka/autoclip/blob/3cb261fb96c9547e4e0778becb1bddadae48e54b/README.md) | [拾光](../../projects/01-autoclip) 接收本机视频、点播或直播。用文字和参考图找画面，配双语字幕，在时间轴改片段并导出竖屏。按日期安排发布，导入导出 CSV、JSON 和日历。 | 换顺序后仍能找到目标画面，[五次本地检索](../../projects/01-autoclip/examples/search-results.json)均命中。OpenCLIP 使用英文短语测试。排期和素材包保存在本机，未连第三方账号发稿。 |
| [02 unslop](https://github.com/heydamir/unslop/blob/86c7e48a902b3ebab404a79489efdf16ae068773/README.md) | [界面校样](../../projects/02-unslop) 选择页面区域，检查遮挡、对比度、间距、触控、文字和动效。生成分步修复报告、候选网页与[修改录像](../../projects/02-unslop/examples/story.mp4)。 | 手机示例横向溢出从 188 像素降到 0。在 Chrome 实际复测样式。品牌风格、文案和复杂布局需人工判断。 |
| [04 portwatch-vi](https://github.com/4lwayz/portwatch-vi/blob/2b6902b9cc61077f0736109d11716fbbd572b22f/README.md) | [Pitboard](../../projects/04-portwatch-vi) 逐日比较进展、查看原始证据、按显卡筛选、收藏、核对公开仓库状态。附静态榜单、文章、RSS、站点地图和防骗提示。 | 随包 18 期记录，最后一期为 2026-12-11。主榜 18 项，观察名单 27 项。进度是社区报告。未对这些项目进行游戏实机测试，更新需手动执行。 |
| [05 sculta](https://github.com/wrong-nebula/sculta/blob/36d0cfe89252ebdfd3bd8918f3783af2e897d275/README.md) | [Cutplane](../../projects/05-forma) 在浏览器改尺寸、开孔、加凸台，直接导出带颜色的 GLB 和 3MF。本机脚本支持实体布尔、带孔内缩、圆顺接缝、旋转体、曲线路径、装配、检查、回退与格式转换。 | Rust 原生和 WASM 的两份 STL、OBJ 样件逐字节相同。实体曲面、STEP 和局部变形走本机内核。Web 端支持分层 JSON，未覆盖完整脚本和复杂动画资产。 |
| [08 stitch-skills](https://github.com/google-labs-code/stitch-skills/blob/5f0a59a4b58fd4e1eac60b95447bfb8005412902/README.md) | [Screen Workshop](../../projects/08-stitch-skills) 将 16 项上游工作流映射到可执行技能。从文字、图片或前端出发，生成设计规范、导入计划、多页检查、组件、数据面板、手机版和视频。 | 实际构建 Vite 面板、用浏览器走完页面跳转，渲染 [96 帧导览](../../projects/08-stitch-skills/examples/demo/route-tour.mp4)。使用本机 MCP 服务，线上 Stitch 生成、写入与 React Native 真机另验。 |
| [09 opengame](https://github.com/nexu-io/opengame/blob/8b497f8fa76efedcfa763bd20bb793b12366e5a9/README.md) | [小游坊](../../projects/09-opengame) 提供 25 种原创玩法、每种 4 个开局。可编辑航线、关卡、剧情和触发器，合并多人的改动，导出单页、ZIP 和试玩录像。 | 100 个开局均在模拟中通关，25 种玩法在浏览器通关。另对 4 个 WebGL 飞行关做了全程触控验证。可改编已有玩法，新机制仍需写代码，未接入商业发行平台。 |
| [13 pixelfx](https://github.com/patch-gg/pixelfx/blob/5294518ce7c72e48b6100a744596e0acf57f2826/README.md) | [焰点](../../projects/13-pixelfx) 为 244 个原创特效调色、分层和绑定关节。12 套专门设计的表演支持蓄力、接触停顿与目标反应，另有通用施法。 | 核对 5,856 帧和 244 套 PNG/JSON。支持 GIF、MP4、Aseprite 风格帧表。动作与素材采用自有编号，未连接 Patch 发布。 |
| [20 claude-animated-shorts](https://github.com/mromidev/claude-animated-shorts/blob/e3b817b6afc6cd413466d43f11ba31209e034bbf/README.md) | [灯岛](../../projects/20-claude-animated-shorts) 把剧本拆成镜头，设置角色、环境、镜头、转场与声音。单镜重渲染后合成 MP4、SRT 和检查表。 | 实际解码 18 秒和 56 秒两部原创样片。长片含 4 个角色、5 套场景、14 个镜头。文字解析用本地规则，样片使用原创环境拟音。 |

## 开发、协作和工具

| 参考版本 | 本仓库里可以做什么 | 实际检查与差异 |
| --- | --- | --- |
| [03 rust-anything](https://github.com/erkamyaman/rust-anything/blob/288cd5c2c8cfd3a8fd5883c06e43d41e0bf09e4e/README.md) | [Ferry](../../projects/03-rust-anything) 录制旧程序行为、生成 Rust、对照结果。可把 Python 模块热点接到动态库，影子运行后启用或撤回。 | 另以手写 Rust 对照真正的 CPython colorsys 和 Go path，共 24,851 个用例通过。自动翻译受语法限制，整套应用可用命令回放，不能保证迁移后加速。 |
| [06 crossdesk](https://github.com/kunkundi/crossdesk/blob/5b49f8cc29e729c07c89e295232dc4b4d7e1283a/README.md) | [同窗](../../projects/06-crossdesk) 配对后通过浏览器或终端看屏、切屏、传文件和文字。支持分组设备墙、Sixel、缩放平移、WebRTC 视频音频、控制授权、暂停与收回。 | Chrome 检查 JPEG、VP8、H.264 和音轨。三台练习主机验证按组投递和逐台审批。隔离的 X11 窗口会响应真实输入并改变截屏。未用个人主屏幕测试，未提供无人值守接管和公网设备中心。 |
| [11 plugins](https://github.com/cursor/plugins/blob/6806285baa693aa11896f68bdb1b9d12d54ff779/README.md) | [Plugin Bench](../../projects/11-plugins) 创建插件、维护本地市场、检查入库范围与命令、生成可复查的 ZIP。 | 三个本地插件和一个远端声明参与打包与恢复。另用第 08 项检查 16 个技能。没有自动合并、线上商店发布或上游全部第三方服务。 |
| [12 Reloc](https://github.com/Reukix/Reloc/blob/5ee13f299d02a16b49c3e9623b78bce025ce409f/README.md) | [RouteCast](../../projects/12-reloc) 用地图、坐标或 GPX 规划路线。支持固定点、摇杆、巡航、步行、折返、轨迹库、快捷指令和本机 NMEA 输出。 | 在 iOS 26.5 的 iPhone Air 模拟器上测试实际回放、暂停、继续、停止和报文显示。定位数据进入自己的测试 App、Xcode 或本机接收器。未修改系统定位或接入 MFi 配件。 |
| [14 tailcat](https://github.com/tailscale/tailcat/blob/755f707760abe40c9f273aa3c11736d2c7ce9f3f/README.md) | [Paperpipe](../../projects/14-tailcat) 用一次性邀请或配对公钥传消息、文件和目录，支持二维码、双向速率、延迟测试和 Go 库调用。 | 实跑两个进程、临时 HTTPS DERP 和协商后转 UDP。协议与上游地址不互通。未测真实公网 NAT，不开放远程命令或通用代理。 |
| [15 ego-lite](https://github.com/citrolabs/ego-lite/blob/98d33c9de9d3a3d5dcfe1fe9cea64c8cf0feb29f/README.md) | [Tab Cabinet](../../projects/15-ego-lite) 使用独立浏览器空间，支持并行任务、标签、嵌套页面、下载、截图、逐步确认、MCP 和 JavaScript 调用。 | 本机 Chrome 测试两个同时工作的空间、两层 iframe 和跨重启隔离。真实网站需在专用窗口登录，未导入日常浏览器会话。 |
| [18 treg](https://github.com/superdesigndev/treg/blob/1e9861103ba3182714813b75dcd6eb9ce5856ecd/README.md) | [Relay Desk](../../projects/18-treg) 从 MCP 和 OpenAPI 发现工具，按成员、团队、价格与额度选择供应方。可按成员权限发现团队技能、在新目录安装，并调用已登记的本机程序。 | 本机服务验证计量和凭据隔离。6 个并发客户端只能成功安装一次，12 次本机调用各自留下审计记录。没有线上计费、商业供应方或企业 SSO。 |

## 系统与推理

| 参考版本 | 本仓库里可以做什么 | 实际检查与差异 |
| --- | --- | --- |
| [07 llm.asm](https://github.com/alesha-pro/llm.asm/blob/171054338368f302e40abc57390d82e8d6297adb/README.md) | [启动盘里的模型](../../projects/07-llm-asm) 在 Linux、BIOS 练习镜像、Multiboot 与 UEFI 路径运行。后两种直接读 Qwen2、Qwen3 稠密 GGUF。 | QEMU 里两种启动路径都实跑 1.5B 权重，连续 8 个词元的编号和最高分与桌面版一致。另一输入在第 5 个词元自然结束。BIOS 键盘示例用自训小模型。引导与推理使用汇编和 C，分词在主机完成，未实现上游全套裸机 GPU 环境。 |
| [10 nvdriver](https://github.com/nvdriver/nvdriver/blob/f8dcbbf8478791be1806ae69f0275dd20cf804cf/README.md) | [NV Probe](../../projects/10-nvdriver) 读 PCIe 状态、比对变化，用 CUDA Driver API 子集执行 PTX。Linux 可加载内存队列，Mac 可将相同指令编译成 Metal 着色器。 | M3 Pro 回读 1,172 个数并逐项通过。另用 ptxas 汇编、在虚拟机测试队列。尚无自有 NVIDIA 固件与物理显存管理、通用 CUDA 或显示驱动。 |
| [16 xnulinux](https://github.com/AFK-surf/xnulinux/blob/e1aacf6ce3018139ac3457b0e540056818fd3af1/README.md) | [Darwin 调用实验](../../projects/16-xnulinux) 为 ARM64 客户程序处理 Mach 端口、消息、匿名映射、页权限、文件、共享内存和等待通知。 | ARM64 与 x86-64 Linux 虚拟机均实装模块。文件存储在会话内，调用层仅实现列出的接口，未运行完整 XNU、APFS 或 WindowServer。 |
| [17 WSM](https://github.com/mxhm11cr/WSM/blob/869e370b91bfc2ffb1f3ead8d0b87a8e47b6b0c8/README.md) | [Window Seat](../../projects/17-wsm) 载入 ARM64 Mach-O 和受支持的应用包。自制便签直接运行编译过的按钮回调。另可通过授权 SSH 连接 Mac 上的指定窗口。 | 使用自制程序与独立窗口。把 Mac 编译的同一份程序交给 Windows，对照 9 个控件、七步状态变化和文件字节。兼容层覆盖有限的系统与 AppKit 接口，不能在本地运行完整 Xcode 等大型应用。 |
| [19 DeepInfer](https://github.com/deepseek-ai/DeepInfer/blob/cdd32f0ce5827ccdb817745d961d27c5353ec61e/README.md) | [Pocket Infer](../../projects/19-deepinfer) 实跑 Qwen2/R1 蒸馏款，支持混批、流式、受限输出、前缀缓存和草稿验证。另有 V4.1 文本、视觉、稀疏检索、记忆表、专家路由、上下文分区与有界回放。 | 1.5B 权重在 Apple GPU 核对 64 个预测位置。V4.1 核对 48 个分片的全部张量头与 7 个矩阵的抽样值。实跑完整 32 层视觉编码器，缩小配置验证图文联合推理。没有运行整套 V4.1 或多机专用算子。 |
