# 界面校样 · UI Redline

给一个本地 HTML 或预览地址，拿回电脑和手机的前后截图、定位到元素的问题清单、一份可试用的 CSS。灵感来自 [unslop](https://github.com/heydamir/unslop)，检查和样式计算独立编写。

## 先试一张待寄清单

需要 Node.js 24 和已安装的 Google Chrome。

```sh
npm ci
node skills/ui-redline/scripts/redline.mjs examples/receipt.html review
sh test.sh
```

打开 `review/report.md`。例子故意把收据宽度写死成 560px。390px 的手机原先要横向滚动 188px 才看得到右端，预览会把收据缩回屏内，调深浅色字，给打印按钮增加点击面积。

| 手机原页，截图含横向滚动区 | 应用候选样式 |
| --- | --- |
| ![收据过宽](examples/phone-before.png) | ![完整收据](examples/phone-after.png) |

## 检查自己的网页

```sh
node skills/ui-redline/scripts/redline.mjs http://127.0.0.1:5173 review-local
```

命令用独立浏览器分别检查 1366 × 900 和 390 × 844 两个 CSS 视口，在同一页面临时注入 `candidate.css`，重新测量后输出四张 PNG、`report.md` 和 `report.json`。原网页文件保持不变。报告会保留仍待处理或因修复而新增的问题。只检查有权访问的页面，截图可能含私有内容。

- 小字号、短行距、偏小按钮和越界容器可试调。纯色背景会合成透明颜色，尝试向更清楚的黑或白方向小幅调色。普通文字用 4.5、大字用 3 作对比度参考。
- 标题跳级、图片缺少替代文字、控件缺少名称、字体层级过多需要人工判断。渐变、复杂叠层和图片上的文字要对照截图。工具只检查主文档当前可见的 HTML 元素，无法判断完整可访问性、后续状态或所有响应式区间。
- 候选样式使用结构选择器和强制优先级方便预览。合入工程前，请把有用的规则移回原组件。禁止内联样式的页面可能需要在开发环境预览。

## 作为 Agent 技能

把 [skills/ui-redline](skills/ui-redline) 整个目录复制到项目的 `.agents/skills/` 或 `.claude/skills/` 下，并在复制后的技能目录安装 `npm install --no-save playwright-core@1.66.1`。让助手使用 `ui-redline` 检查预览地址，再按真实操作路径整合样式和文字。

## 只修一块，逐步看结果

[看 6 秒实录](examples/story.mp4)。以下命令额外需要能编码 H.264 的 FFmpeg。`--copy` 仅接受本地原文件旁尚不存在的 HTML 文件，保留相对图片、脚本和事件处理器。

```sh
node skills/ui-redline/scripts/redline.mjs examples/receipt.html review --selector main --story --copy examples/polished.html
node skills/ui-redline/scripts/redline.mjs examples/polished.html review-copy
```

`--selector` 指定一个唯一的正文区域。`direction.md` 会根据页面标题、任务、主按钮、已有强调色和问题位置安排修订重点。`passes.json` 记录每一步两种视口合计的剩余问题。`--story` 重新截图并输出 960 × 960 的静音 MP4。例子从 17 个问题开始，依次放大点击区域、调整对比度、增大注释字号、收回手机越界布局。副本会嵌入候选样式，适合离线试用。手工选定后再把规则放回源组件。

本轮新增同组间距与圆角异常、光影叠加、无指向按钮、长段落行宽和减少动态时仍循环的动效检查。只用同组多数值修正单个明显异常的间距或圆角。动效改动只在 `prefers-reduced-motion: reduce` 下生效。阴影、渐变和语义问题保留给人复核，避免把品牌识别特征一概移除。

## 上游对照与验证

对照 [2026-12-26 的 unslop 说明](https://github.com/heydamir/unslop/blob/86c7e48a902b3ebab404a79489efdf16ae068773/README.md)，补了局部审查、方向建议、分步调样、可打开副本和方形短片。`sh test.sh` 会用真实 Chrome 重新载入副本，检查 CSS 作用域、重复组件与动态偏好，并通过 ffprobe 核验视频帧尺寸、时长和音轨。这里不调用付费生图服务，也未自动重写任意 React/Vue 工程，源组件的最终文案与美术取舍交给技能和使用者。
