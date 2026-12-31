---
name: stitch-variants
description: 设计 Google Stitch 单变量对照方案，比较两个 HTML 审核结果，发现按钮丢失、标题变化和颜色变量偏移。适用于选择设计变体或回归检查。
---

# 比较两份候选稿

先把不能改动的内容写成一行，例如“下一班列车、目标站、开启提醒三者在首屏可见”。再选一个变量，例如线路图的横竖方向。保持任务、样本数据、设备和主操作文字相同。

若用户要求生成变体，通过 Stitch MCP 的工具列表核对版本和参数。v1 可查看 `generate_variants`，v2 可通过已有画布节点和 `conversation_send_message` 明确要保留的内容。先记录原始屏幕 ID，以便找回同一版本。生成后分别取得两份页面。

用以下结构准备两份 JSON，也可以使用 stitch-review 的审核结果。

```json
{"headings":[{"level":1,"text":"到站提醒"}],"actions":["开启提醒"],"variables":{"--route":"#143f68"},"colors":{"#143f68":1},"issues":[]}
```

运行 `python3 scripts/compare.py old.json new.json`。若只要求改颜色而 `actionsRemoved` 非空，回到页面检查操作是否真的丢失。根据相同的用户目标对照截图和实际操作步数，说明取舍，保留能更好完成任务的版本。

需要实际调用计划时运行 `python3 scripts/request.py spec.json`。提供 project、screen、api、mode、change。mode 为 edit 或 variants。后者可加 count（1 至 5）、aspect 和 preserve。v1 使用编辑或变体工具，v2 将原屏定位到 canvasNodeIds。读取请求并检查目标后再由获准的 MCP 客户端提交。
