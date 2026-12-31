# 小游坊 · 25 种原创玩法，100 个开局

[下载《潮汐收信人》](examples/boat.html) 后双击 HTML 即可离线玩。左右拖动小船，躲开暗礁，接住七颗星。也可以先看 [6 秒试玩录像](examples/trailer.mp4)或[全部开局的实测记录](examples/balance.csv)。

![游戏工作台](examples/studio.png)

## 直接玩 3D 飞行

[下载《云顶快线》](examples/flight.html) 后用支持 WebGL 2 的浏览器打开。飞机、浮岛、风车和灯塔都在本机绘制。也可看 [6 秒实录](examples/flight.mp4)、[游戏配置](examples/flight.json)、[改编工作台](examples/flight-studio.png) 和 [航线编辑器](examples/flight-editor.png)。

![四种飞行环境实测](examples/flight.png)

- 左右键切换航道，上下键控制高度。触屏可直接点底部的六格位置，或在画面上拖动。先看上方的下一门提示，再提前转向。
- 金色门环是当前目标，远处蓝绿色门环预告后两门。飞机切换航道需要时间，机身中心实际穿过门环平面时才判定。漏门会减一次机会，达到目标分通关。
- 在工作台搜索「立体飞行」，选择飞行场景，点「编辑 3D 航线」。可以逐门改高低和左右位置、插入或移除门环，调整相机视角、跟拍距离、门环半径和机身颜色。点「应用航线」，返回试玩，确认后导出 HTML。
- 关卡库中的 `channel.0` 至 `channel.3` 分别使用晨曦风车港、雪岭松林、流光夜航和碧海浮岛。四关保留在原来的 100 个开局里。

```sh
node arcade.mjs edition channel.2 > night-flight.json
node arcade.mjs simulate night-flight.json
node arcade.mjs export night-flight.json night-flight.html
```

`course` 中的 0、1、2 分别表示左、中、右航道。`flight.altitudes` 里的 0 和 1 分别表示低空和高空。两列均按门环顺序循环。没有填写 `course` 时，航道由种子决定。`flight.scene`、`paint`、`camera`、`fov` 和 `radius` 控制环境、涂装、跟拍距离、垂直视角和门环半径。[渲染器](flight-view.js)用 WebGL 2 的深度缓冲区、透视相机、定向光、距离雾及程序化天空。导出的 HTML 已内嵌这些代码，无需网络。

## 选一关，改成自己的游戏

本目录使用 Node.js 22.12+。执行以下命令，打开终端显示的地址。

```sh
npm ci
npm run dev
```

1. 点击「100 个开局」，按玩法、作品名或编号查找。比如「双礁湾」有连续两块礁石，「灯桥」要走过三段弯道。每种玩法都有默认版和三种专门设计的开局。
2. 右侧可以直接调数值。也能用规则助手输入“日落跑酷，5 条命，目标 10 分，标题《月上行》”。改编会重置试玩，支持撤销和重做。
3. 进入「项目工坊」。可以逐格改迷宫、推箱或填图的地图，修改分支故事，画 12 × 12 徽章或导入自己的透明 PNG。迷宫会检查能否走到所有星星和出口，推箱会搜索实际推法。
4. 在「事件规则」里添加一次性的触发动作。例如得到第 1 分后奖励 5 秒，剩余 10 秒时提示玩家。回到「发布包」运行完整操作、漏按一半、静置三组测试。
5. 「我的作品」在浏览器中保留多个版本。「保存 JSON」便于换电脑继续编辑，「导出游戏 HTML」提供离线单文件。「发布包」可选横屏侧栏、结局按钮和 HTTPS 地址，下载含首页、嵌入页、JSON 与检查结果的 ZIP。

触摸和键盘都能玩，Esc 暂停或继续。启用系统减少动态效果后，开场静止，游玩只保留必要运动。

## 玩法索引

| 类型 | 编号 | 可改编的内容 |
| --- | --- | --- |
| 接星、跑酷、轨道、反应 | `catch` / `jump` / `orbit` / `tap` | 星星和暗礁的落点、箱子间距、圆弧角度、亮灯次序 |
| 叠楼、立体飞行、滑翔、射线 | `stack` / `channel` / `glider` / `aim` | 平台宽度、门所在的航道、缺口高度、瞄准点序列 |
| 弹球、平衡、三线守卫 | `rebound` / `balance` / `tower` | 初始速度、重力偏移和阵风、敌人的来袭方向 |
| 花园、配对、记忆、圆盘 | `garden` / `pairs` / `echo` / `hanoi` | 联动顺序、卡组排列、闪灯序列、盘数与初始位置 |
| 迷宫、管线、填图、推箱 | `maze` / `pipes` / `picture` / `warehouse` | 走廊、管线路径、图案、货架和目标位置 |
| 连线、消除、滑块、速算 | `route` / `fuse` / `slide` / `math` | 禁行格、珍珠分布、滑块初始布局、题型和数字范围 |
| 分支叙事、远征 | `story` / `voyage` | 文本、选择与去向、风暴顺序和路线长度 |

[关卡数据](catalog.js)中的 `course`、`board` 和 `dialogue` 随工程一起保存。通过 JSON 可以精调其余玩法的参数。新增机制需要在 [engine.js](engine.js) 或 [gameplay.js](gameplay.js) 中编写逻辑、输入与绘制。

## 终端和多 Agent 协作

```sh
node arcade.mjs catalog 迷宫
node arcade.mjs edition maze.2 > maze.json
node arcade.mjs edit maze.json '星云配色，时限 90 秒' > night.json
node arcade.mjs simulate night.json
node arcade.mjs export night.json night.html
```

`node arcade.mjs list` 列出编号、配色和参数范围。`node arcade.mjs new '森林迷宫'` 也可直接起稿。导出时使用新文件名。

需要不同设计者同时改一份底稿时，先创建项目，再各自提交基于同一版本号的改动。工作目录默认在 `arcade-work/`，可设置 `ARCADE_HOME`。

```sh
node arcade.mjs create harbour examples/boat.json
node arcade.mjs propose harbour 1 artist examples/art.json
node arcade.mjs propose harbour 1 designer examples/rules.json
node arcade.mjs open harbour
node arcade.mjs review harbour artist designer
node arcade.mjs verify harbour
node arcade.mjs trailer harbour
```

`review` 同时检查字段冲突和版本是否过期。`restore harbour 1` 会从第一版创建一个新版本。`merge examples/boat.json examples/art.json examples/rules.json` 也可以一次合并，输出到终端。

`verify` 用离线浏览器启动游戏，记录 50 个时间采样、结果与封面。`package` 验证后创建 ZIP。`trailer` 另调用 FFmpeg 把 72 帧真实操作做成 6 秒 MP4。文件保存在 `arcade-work/harbour/builds/v2/`。这些命令及 `simulate` 均可再传一份回放 JSON，例如 `[[0.4,"ArrowLeft"],[1.8,115,400]]` 表示第 0.4 秒按左键，第 1.8 秒点画面内的坐标。时间采用秒，画面采用 420 × 640 逻辑坐标。

### 智能体入口

- `node /绝对路径/arcade.mjs mcp` 启动 [MCP stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)。15 个工具覆盖目录、指定开局、草稿、合并、导出、模拟、项目列表、创建、读取、提案、审查、恢复、验证、打包和预告片。详见 [SKILL.md](SKILL.md)。
- 默认通过本地规则编辑。若指定 `ARCADE_MODEL`，开发服务还提供可选的模型助手。默认连接 `http://127.0.0.1:11434/v1/chat/completions`。`ARCADE_URL` 可改成支持 JSON Schema 的完整地址，`ARCADE_TOKEN` 可提供鉴权。模型只收到基础配置、明确要求和文字指令，用户写明的标题和数值优先。前端静态包不包含模型凭据。
- 例如 `ARCADE_MODEL=local node arcade.mjs model '请做一个森林迷宫，标题《小木屋》，时限 90 秒。'`。模型名须换成实际安装的模型。本机测试使用了 DeepSeek-R1 1.5B 和 llama.cpp。

## 与上游对照

按 [OpenGame 2026-12-29 的 README](https://github.com/nexu-io/opengame/tree/8b497f8fa76efedcfa763bd20bb793b12366e5a9#readme) 独立实现。

| 上游场景 | 本次补齐 | 当前范围 |
| --- | --- | --- |
| 模板和二次创作 | 8 种玩法扩到 25 种，每种 4 个可编辑开局 | 24 种 Canvas 玩法及一种原生 WebGL 2 飞行玩法，支持四套三维场景、航线和相机编辑 |
| 创作、协作和素材 | 手绘图标、PNG 导入、关卡和剧情、规则、版本提案及 15 个工具 | 本地 MCP 与结构化模型配置，不含商业素材生成服务 |
| 测试和宣传 | 三档输入模拟、浏览器试玩、封面和预告片 | 单人测试，预告为 6 秒实录，无音轨 |
| 发布 | 保存作品、导出单文件、嵌入页、ZIP 和可选结局按钮 | 本地生成文件，不绑定外部平台，不代发广告，不承诺通过特定渠道审核 |

## 复验

安装系统 Google Chrome、FFmpeg 和 ffprobe 后运行 `sh test.sh`。也可先执行 `npx playwright install chromium`，再用 `CHROME_CHANNEL=chromium sh test.sh`。设置 `ARCADE_SCREENSHOTS` 可保留实测截图。

测试包括 25 种游戏的离线打开、按键和触摸通关、重玩，动作类还测了失败。浏览器中的动作关使用三分短局。100 份原始配置另以每秒 60 步的实际游戏逻辑跑到结局，完整参考操作均通关，静置均失败。另以触屏输入逐一通关四个完整的三维飞行开局，检查深度绘制、迟转导致的失误、键盘升高和手机改航线后的离线成品。[逐关分数](examples/balance.csv) 同时列出了删掉一半操作后的表现。自定义关卡与速度会改变时机，原先的输入序列可能失效。

界面使用 React、GSAP、Lenis 和改编自 [React Bits](https://reactbits.dev/animations/animated-content) 的入场组件，见[组件许可](REACT-BITS-LICENSE.txt)。
