---
name: stitch-walkthrough
description: 为一组本机 Stitch 屏幕创建按实际操作顺序播放的竖屏静音 MP4，适合比较变体或展示重点流程。
---

# 生成操作路径短片

按使用者的点击顺序排好独立 HTML 页面。先检查每页最重要的操作是否在手机首屏，接口数据应为用户允许对外展示的样本。

需要 Node 24、Google Chrome、playwright-core 与 FFmpeg。运行 `node scripts/video.mjs walkthrough.mp4 entry.html detail.html done.html`。每页展示两秒，使用本地屏幕截图生成静音 H.264 文件。录制不执行导出 HTML 的脚本，动态内容请先保存静态副本。

抽查第一帧、页面切换和结尾，确认字没有被截断，交付时说明这是按页面顺序展示的演示。

如需可编辑的 Remotion 工程，在完整 Screen Workshop 根目录运行 `node skills/stitch-walkthrough/scripts/remotion.mjs work/film --mp4 work/film.mp4 examples/first.html examples/second.html`。生成的 src/Film.jsx 负责组合镜头，Player 支持手动定位。录制时按 24 FPS 逐帧渲染后交给 FFmpeg 编码。只需播放器工程时省略 `--mp4` 和对应路径。
