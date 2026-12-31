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
