---
name: lode-arcade
description: Build or remix original browser mini-games, merge independent art and gameplay edits, test the exported file and hand off playable offline HTML using the Lode Arcade studio.
---

# 小游坊创作流程

在本文件所在目录运行以下命令。先用 `node arcade.mjs list` 看可用玩法、主题和数值范围。用户给了已有作品则直接读 JSON，保留原稿。

1. 用一句话确定玩家的动作和胜利条件。用 `node arcade.mjs new '森林迷宫，种子 211' > draft.json` 生成第一份配置。标题可写在书名号里。
2. 需要协作时，把同一份底稿交给策划和美术。策划只给目标、时限、速度、机会和种子，美术只给标题和色调。每份改动都是一个 JSON 对象。参考 `examples/rules.json` 和 `examples/art.json`。益智模式的目标固定，只改时限与种子。
3. 用 `node arcade.mjs merge draft.json art.json rules.json > merged.json` 合并。遇到字段冲突时先决定最终设计，不要让后写的文件直接覆盖先前方案。MCP 方式可以对 `arcade_merge` 传入 `spec` 和 `patches`。
4. 用 `node arcade.mjs export merged.json game.html` 生成新文件，或将 `arcade_export` 返回的整段 HTML 存到指定位置。文件包含全部游戏代码和画面。用户可通过工作台导入 JSON 再改动。
5. 在离线浏览器中用真实按键和触摸试玩成品。验证开局、得分、暂停和重新开始。改动了核心逻辑时执行 `sh test.sh`，原版和新增玩法都要走到结局。
6. 用户需要超出八种现有玩法的机制时，修改 `design.js` 的模式、`engine.js` 的初始化、绘制、输入和结束条件，补 `studio.jsx` 选择图标和 `playtest.mjs` 的实际通关路径。引擎源码须保持独立可内联。同步刷新 `examples/boat.html` 并核对文件。
7. 交付 HTML、可再编辑的 JSON 和最短操作说明。发布到外部平台前依用户授权执行。
