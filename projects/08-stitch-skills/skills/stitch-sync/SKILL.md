---
name: stitch-sync
description: 把可信的本机前端或已有 HTML 批量整理为 Stitch 屏幕快照、设计约定和上传计划，再对照 file_get 的结果逐页验证。
---

# 从前端到设计

使用 Screen Workshop 完整技能包和 Node 24、Python 3.11、Chrome。项目目录先安装 npm 依赖。

`node scripts/sync.mjs prepare site.json <页面目录或本机预览地址> transfer` 先检查站点图。目录中每个文件名等于页面 ID 加 .html。使用本机地址时，每个页面可提供 path，默认路径为斜杠加 ID。只处理可信页面，脚本会实际打开它们。

先核对 captures.json、screens 与 theme。确认标题、主操作和私有信息范围后，再决定是否用 stitch-roundtrip 向指定项目提交 plan/upload.json。这个步骤可能产生真实项目改动。不要因为生成了清单就自动发送。

读回源文件后运行 `node scripts/sync.mjs verify transfer/plan/upload.json result.json`。程序对比路径与正文，报告匹配、变动和缺失。遇到后两种情况，先检查远端版本和内容差异，不要重复请求创建屏幕。
