---
name: stitch-site
description: 把多页设计需求整理成 SITE.md、连通性检查和 Google Stitch V2 请求清单，用于站点规划、屏幕生成、编辑或批量导入已有设计。
---

# 规划可走通的路径

准备一个 JSON。`project` 使用目标 Stitch 项目 ID，草稿可用 draft。填写 `title`、`audience`、`purpose`、`direction` 和 `device`（MOBILE 或 DESKTOP）。`pages` 是有序列表，第一项为入口。每项包括唯一英文短名 `id`、标题 `title`、目标 `goal`、分区 `sections`、异常状态 `states` 和按钮文字到目标 ID 的映射 `links`。已有屏幕可写 `canvasNodeId` 做局部修改。

运行 `python3 scripts/site.py site.json new-plan`。若要迁移已有页面，追加 `--screens screens --design DESIGN.md`。screens 目录必须有与每个 ID 同名的 HTML，不会递归上传整个工程。先检查 SITE.md 中的目标和跳转，补齐不可达页面。

generate.json 用于生成或编辑，upload.json 用于导入已有页面，按任务选其一。后者含实际文件内容，先检查私有数据和地址，再确认目标项目及费用授权。脚本只生成清单。提交后用画布节点和回读文件核对页面，操作中断时先查已有结果，避免重复创建节点。
