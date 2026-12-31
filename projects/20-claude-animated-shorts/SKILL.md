---
name: lantern-stories
description: Turn an original short story into timed shots, a Three.js scene, a contact sheet and a vertical MP4 with the Lantern Stories project. Use for storyboard drafting, editing and deterministic rendering.
---

# 灯岛短片创作

从本文件所在目录工作。参考 `examples/lighthouse.json` 和 `README.md` 的字段表。输出使用新的文件名，保留用户原片和分镜。

1. 把用户的故事提炼成一次可见变化。写清角色最想做的事、阻碍、选择和结果。每个镜头只交代一个变化。
2. 先列秒数和短字幕，短句留给表情和动作停顿。总时长以各镜头的 `round(seconds * fps)` 之和除以帧率为准。无对白可以留空字幕。
3. 如果故事发生在灯岛，直接写新的 JSON。小灯匠站在 `[1, 0.135, 1.31]`，眼睛高约 1.6。灯室中心在 `[-1.28, 5.04, -0.55]`，小船从 `[7.9,-0.46,-7.1]` 驶向 `[5.47,-0.46,0.15]`。相邻镜头的星星和船只进度应衔接。建立镜头先看全景，角色决定时切近景，重要动作给手和脸留空间。
4. 用户需要不同场景时，在 `stage.js` 增加独立建模与动作函数，在 `timeline.js` 装入对应动作名。按帧求关节、视线和镜头坐标，保持同一帧反复渲染的结果一致。原角色、布景和分镜不要被覆盖。
5. 运行 `node render.mjs my-story.json my-board.png 288`，打开图检视每个中间帧。注意角色眼睛有没有被道具挡住，船和地平线有没有出画，字幕在手机尺寸能否读清。
6. 调整后执行 `node render.mjs my-story.json my-movie.mp4 540`。用 `ffprobe -v error -show_entries stream=codec_name,width,height,duration,nb_frames -of json my-movie.mp4` 核对帧数和时长，另查剪切点前后画面。
7. 交付分镜、预览图与静音 MP4。不要把尚未渲染的 JSON 当做成片。网页可通过 `npm run dev` 启动，适合让用户试改字幕、动作和节奏。
