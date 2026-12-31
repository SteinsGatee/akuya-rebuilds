---
name: stitch-loop
description: 从包含多页目标与导航的单一简报或现有 Stitch HTML 生成 React/Vite 工程，在真实浏览器里逐页检查点击、键盘、溢出和标题，再修复能确定的缺口。
---

# 多页生成与复测

需要完整 Screen Workshop、Chrome 和已安装的 Node 依赖。从项目根开始运行 `node skills/stitch-loop/scripts/loop.mjs examples/site.json examples work/site`。只有简报时，把第二个位置换成 `--draft`，得到基于简报的本地线框稿。不要将其描述为远端生成的设计。

先按清单核对入口、每个动作名称和目的地。编译器使用导出屏幕中已有的同名按钮，不能唯一定位的入口会停下。测试用 390px 触屏与 1280px 键盘检查跳转。缺少明确的链接、一级标题或布局约束时，修复只写入生成工程并重新构建一次。

打开 checks/validation.json 和对应截图。保留修复前后的差异。未解决的内容、数据请求、登录及业务逻辑要在宿主应用里接入并另测。
