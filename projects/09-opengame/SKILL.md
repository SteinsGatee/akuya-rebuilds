---
name: lode-arcade
description: Build, edit and test original browser games, combine agent proposals, and export local HTML, release ZIPs and gameplay trailers using Lode Arcade.
---

# 小游坊

先用 `arcade_catalog` 查看 25 种玩法和 100 份开局。所有项目工具都在 `ARCADE_HOME` 目录下工作，默认是当前目录下的 `arcade-work`。

1. 使用 `arcade_edition` 读取 `{"id":"maze.2"}`，或用 `arcade_draft` 传入 `instruction`。输出是可编辑的 JSON。`board` 保存关卡格子，`dialogue` 保存故事，`course` 的结构请参考同一玩法的 `catalog.js` 示例。
2. 用 `arcade_create` 传 `project` 和 `spec`。`arcade_projects` 列项目，`arcade_open` 返回版本、配置和未合并改动。
3. 多人协作时把同一版交给不同作者。策划负责目标、机会、时间和触发规则，美术负责色调、主色与徽章，关卡作者负责地图和对白。每名作者用 `arcade_propose` 提交 `project`、基于的 `revision`、自己的 `author` 和 `patch`。不向模型发送用户图片。
4. 先读具体改动，再用 `arcade_review` 传 `project` 和作者数组 `authors`。冲突会指出字段，旧版本不会静默覆盖新稿。`arcade_restore` 可指定 `revision` 恢复。无需持久化时用 `arcade_merge` 合并 `spec` 和 `patches`。
5. 用 `arcade_simulate` 传入 `spec` 比较参考、弱化和静置操作。大幅调整时机后，按 README 另写适合这版的回放。检查低难度是否也有明确玩法，高难度是否给足反应时间。
6. 对项目运行 `arcade_verify` 检查浏览器启动和截图，使用实际键盘或触摸测试开局、得分、失败或替代路径和重玩。新增玩法时同步修改引擎、输入、关卡表、参考回放和浏览器测试，再运行 `sh test.sh`。
7. `arcade_export` 返回离线 HTML 源码。`arcade_package` 生成静态发布 ZIP，`arcade_trailer` 再附 MP4。交付工程、可玩成品、控制方式和实测范围。用户明确指定外部发布之前，只在本地准备文件。
