---
name: stitch-theme
description: 在原文件旁的独立目录应用已确认的设计变量，创建或更新 Stitch 的 DESIGN.md，并为指定画布节点生成主题调整与回读请求。
---

# 主题变更

准备含 DESIGN.md 和 tokens.json 的目录，以及含 ID 和可选 canvasNodeId 的站点清单。运行 `python3 scripts/theme.py site.json theme screens reviewed`。此时只生成本机页面副本和 theme-plan.json。

脚本接受十六进制颜色和简单尺寸。需要复杂表达式时先人工确认依赖。用 stitch-review 在目标尺寸检查新副本，优先修复对比、换行和操作尺寸问题。

只有首次添加设计系统节点时才加 `--create`。缺少 canvasNodeId 的页面不会加入远端修改命令。先确认项目号、节点和改动，再按用户授权调用 stitch-roundtrip。核对文件版本、画布和实际更新后的页面。
