---
name: stitch-shadcn
description: 初始化兼容 shadcn/ui 的本地组件目录和注册表，构建带筛选、排序、翻页、CSV 导出与无障碍详情弹窗的 React 数据表。
---

# 本地组件注册表

在完整 Screen Workshop 中运行 `node skills/stitch-shadcn/scripts/kit.mjs work/table`。进入生成目录后运行 `npm install`、`npm run dev`。这会在新工程中提供 components.json、jsconfig.json、Tailwind Vite 插件、registry.json 与包含源码的 public/r/records-table.json。

已有应用先检查别名、主题变量、注册表依赖和同名文件。需要对照时先生成到空目录，不覆盖用户已有的组件实现。表格的 fields 顺序即显示顺序，每个字段使用稳定 key 和可读 label。标题按钮负责排序，检索针对当前记录，导出包括所有命中页。

鼠标、触控和键盘各走一遍。检查无结果状态、弹窗焦点、Escape、窄屏显示、导出内容与原始数据一致性。组件只在本机生成，不需要远端注册表写权限。
