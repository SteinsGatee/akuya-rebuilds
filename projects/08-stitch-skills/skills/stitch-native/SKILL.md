---
name: stitch-native
description: 将同一组 Stitch 页面输出为可嵌入 React Native 的 App.jsx、平台组件、操作映射和返回栈，供移动端项目接入。
---

# 生成原生入口

从安装好依赖的 Screen Workshop 根目录运行 `node skills/stitch-native/scripts/native.mjs examples/site.json examples work/native`。

以目录为整体接入现有 React Native 工程。App.jsx 使用 SafeAreaView 与 StyleSheet。Android 返回键会沿当前任务历史后退，界面也提供返回按钮。routes.json 中的 missing 是已由显式导航补上的清单入口，业务动作通过 onAction 参数由宿主接管。

检查 screens/actions.json 和实际控件。桌面 HTML 中的复杂控件、动画和可访问性行为不能从静态标记完全推断。请分别用原生目标设备检查布局、输入与返回键。报告要区分构建、模拟验证和真机结果。
