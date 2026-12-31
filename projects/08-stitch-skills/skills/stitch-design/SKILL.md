---
name: stitch-design
description: 根据 Stitch 项目中多个屏幕的样式清单和站点目标生成语义化 DESIGN.md，选择可读的正文、背景和按钮色，并指出跨页冲突。
---

# 设计约定

先取得各屏幕的 HTML，用 stitch-system 生成 tokens.json。运行 `python3 scripts/design.py tokens.json site.json theme`。

核对 theme/DESIGN.md 中的任务与异常状态。角色配色优先沿用稳定的 CSS 变量，枚举候选色时检查亮度对比。若原有背景上找不到合适颜色，建议值可使用黑色或白色。渐变、图片与透明色需要实际查看。冲突项按文件列出，确认属于主题差异还是需要统一。

如果要应用到工程，用 theme/tokens.json 生成本机副本，再检查两种屏幕尺寸和键盘操作。未明确指定远端变更时只交付本地文件。
