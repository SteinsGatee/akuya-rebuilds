---
name: stitch-capture
description: 使用独立 Chrome 把可信的本机前端预览或 HTML 冻结为可检查的静态 HTML，为代码转 Stitch 设计和离线交付保存基准。
---

# 抓取渲染后的屏幕

本技能需要 Node 24、Google Chrome、playwright-core。用 `node scripts/capture.mjs http://127.0.0.1:5173/ screen.html`，也可提供可信的本地 HTML。脚本会真实运行页面脚本，使用隔离浏览器，不读取日常浏览器状态。

静态副本保留渲染后的主要布局、文字和能读取的图片，移除脚本、内联事件、表单输入值和内嵌页面。检查返回的 warnings，核对字体、图标和图表。页面正文与图片可能包含业务数据，分享前逐一复核。若页面依赖登录，使用已有的本机测试预览和脱敏样本，不要搬运个人凭据。
