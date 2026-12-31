---
name: stitch-components
description: 把自包含的 Stitch 页面转换为可在 React 和 React Native 中使用的屏幕组件，导出动作索引供路由和真实业务处理器接管。
---

# 生成可维护的 UI 入口

准备静态 HTML，CSS 和图片应内嵌。需要 Node 24、Google Chrome 和 playwright-core。运行 `node scripts/build.mjs generated screen-a.html screen-b.html`，检查 actions.json 中的操作编号、屏幕次序和控件名称。

从 generated/components.mjs 导入 `createWeb` 或 `createNative`。传入宿主 React，原生端同时传 React Native 组件集合。传 `page` 选择屏幕序号，通过 `onAction(page,id,value)` 映射真实业务。Web 端支持传标签到已有组件的映射，先核对目标组件的属性契约和键盘行为，再替换设计系统控件。

检查上传内容、嵌套布局、图标和表单。原生端的容器、文字、输入、按钮和图片只覆盖基本语义。下拉、手势、硬件返回和无障碍顺序需在目标端试用。保留原始截图供对照。
