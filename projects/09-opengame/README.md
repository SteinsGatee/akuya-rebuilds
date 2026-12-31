# 小游坊 · 八款可改编的街机游戏

[下载《潮汐收信人》](examples/boat.html) 后双击 HTML 即可离线玩。用左右键或拖动小船接星星，避开暗礁，集齐七颗就能通关。

![工作台里的潮汐收信人](examples/studio.png)

## 打开工作台

使用 Node.js 22.12+。在本目录执行以下命令，打开终端显示的地址。

```sh
npm ci
npm run dev
```

左边选玩法，中间试玩，右边可以打一句话改编，例如“日落跑酷，5 条命，目标 10 分，标题《月上行》”。也可以直接调整色板、速度、机会、时限和随机种子。每次有效编辑都会重置试玩，支持撤销、重做。浏览器记住当前作品，保存 JSON 可继续改编，导出 HTML 可直接分享。

| 玩法 | 编号 | 目标与操作 |
| --- | --- | --- |
| 接住星星 | `catch` | 拖船或按左右键接星。漏接和撞礁都会丢一颗心 |
| 跳跃跑酷 | `jump` | 点屏幕或按空格跳过货箱，落地后才能再跳 |
| 轨道对准 | `orbit` | 卫星划过黄色弧线时轻点或按空格 |
| 反应点击 | `tap` | 在窗口熄灭前点星星，或按对应的 1–9 |
| 翻转花园 | `garden` | 点击会同时切换相邻花朵，目标是让花全部盛开 |
| 翻牌配对 | `pairs` | 先后翻开两张相同的牌，凑齐八对 |
| 迷宫寻路 | `maze` | 收集三颗星之后走到右下角出口 |
| 旋转管线 | `pipes` | 顺时针旋转格子，让光从左上角到达右下角 |

益智玩法用方向键移动，空格确认。花园和管线按「提示」会标出下一个推荐格。所有玩法都能用 Esc 暂停或继续。开启系统「减少动态效果」后，标题停在静态画面，游玩保留必要运动。

## 在终端生成和改编

CLI 只依赖 Node.js。以下命令给同一份底稿应用美术和数值两份改动，并导出可玩的单文件。

```sh
node arcade.mjs new '做一个森林迷宫，种子 211' > maze.json
node arcade.mjs edit maze.json '星云配色，时限 90 秒' > night.json
node arcade.mjs merge examples/boat.json examples/art.json examples/rules.json > sunset.json
node arcade.mjs export sunset.json sunset.html
```

`node arcade.mjs list` 查看玩法、主题和参数范围。`merge` 遇到两个协作者为同一字段提交不同值会指出冲突。`export` 需要新文件名。输入都是数据，预览与导出使用相同的 [Canvas 引擎](engine.js)。

## 接入 Agent

- **本地规则**支持中英文玩法、颜色、难度、速度、时限、标题、目标和种子。`new`、`edit` 与默认网页编辑均离线工作。
- **指定模型**可通过 `ARCADE_MODEL` 启用。默认请求本机 `http://127.0.0.1:11434/v1/chat/completions`，可用 `ARCADE_URL` 设完整地址，用 `ARCADE_TOKEN` 设鉴权。运行 `ARCADE_MODEL=qwen3:8b npm run dev`，勾选助手选项后才会发送当前配置与本次输入。模型名换成已安装的名字。终端可用 `ARCADE_MODEL=qwen3:8b node arcade.mjs model '做一款月球跳箱游戏' > moon.json`。
- **多 Agent**可用命令 `node /绝对路径/arcade.mjs mcp` 启动 [MCP stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)。支持 `arcade_catalog`、`arcade_draft`、`arcade_merge` 和 `arcade_export`。最后一个工具返回完整 HTML，由调用方选择保存位置。
- **[创作技能](SKILL.md)** 给出如何拆分策划、美术和测试工作。模型接口只接受经过校验的玩法配置。新机制需在引擎中编写规则、画面和输入。

## 验证

`sh test.sh` 会构建静态站，检查 CLI、MCP、多人改动冲突和本机模拟的模型接口。Playwright 会操作工作台、下载 HTML 并离线打开，再用真实按键和触摸让八款导出的游戏通关、重玩，同时检查四款动作游戏的失败流程。动作关测试使用三分短局。浏览器默认使用系统 Chrome，或先执行 `npx playwright install chromium`，再执行 `CHROME_CHANNEL=chromium sh test.sh`。给 `ARCADE_SCREENSHOTS` 指定一个已存在的目录可以保留截图。

灵感来自 [OpenGame](https://github.com/nexu-io/opengame)。本版是八种原创玩法的 HTML 游戏工作台，附可供智能体编辑的配置和源码。静态版使用 `npm run build`，仅本机开发服务和 CLI 带模型接口。界面使用 GSAP、Lenis 和改编自 [React Bits](https://reactbits.dev/animations/animated-content) 的入场组件，见[组件许可](REACT-BITS-LICENSE.txt)。
