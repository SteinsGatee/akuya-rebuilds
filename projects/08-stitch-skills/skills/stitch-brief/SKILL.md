---
name: stitch-brief
description: 把一张待设计的界面整理为可审阅的 Google Stitch MCP 生成请求。适合已有目标项目、目标用户和具体动作的界面简报。
---

# 一张界面一个请求

给出目标页面对应的 JSON 简报。`project` 是已有项目 ID，`api` 根据服务器提供的工具决定。`generate_screen_from_text` 使用 v1，`conversation_send_message` 使用 v2。用户还在讨论方案时可把 `project` 写成 `draft`，保持离线。

```json
{
  "project": "draft", "api": "v2", "device": "MOBILE",
  "audience": "预约展览的访客", "task": "核对一张门票的入场时间",
  "title": "今日门票", "action": "出示门票",
  "sections": ["场次、日期、入口", "购票人和同行人数", "入场须知"],
  "states": ["已过入场时间", "网络中断"],
  "direction": "入口和时间用大字并排，入场码独占一块留白。"
}
```

`device` 取 MOBILE、TABLET 或 DESKTOP。把目标写成用户可完成的动作。每个屏幕保留一个主操作，列出必须原样出现的业务文字和最容易走错的状态。删除个人资料和访问令牌。

在本技能目录运行 `python3 scripts/plan.py brief.json > request.json`。先读回请求，核对项目、设备、文案和状态。只在用户已要求生成页面时，把请求交给已连接的 Stitch MCP 工具。项目值为 draft 的文件只用于预览。
