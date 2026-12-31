---
name: lantern-stories
description: Turn an original screenplay into animated short films with editable timed shots, multi-character cels, Three.js environments, local Foley, voiceover mixing, review sheets and vertical MP4 delivery.
---

# 灯岛短片工作流

从本文件所在目录运行命令，保留原稿。先读 [剧本文字](examples/spring.txt)、[分镜字段](README.md) 和 [组合示例](examples/spring.json)。

1. 把故事整理成可见的变化。约一分钟的短片可先写 12–15 个镜头，每镜 3–5 秒。开场要让观众知道角色想做什么，最后一镜交代结果。台词不要复述已经能看到的动作。
2. 用 `# 片名` 和 `@名字 造型 #颜色` 定义角色。每行按 `场景 | 秒数 | 景别 | 演员 动作 道具 | 拟音 | 字幕` 安排。多位演员用逗号分隔。执行 `node draft.mjs story.txt draft.json` 得到初稿。
3. 细化角色的起止 XYZ、朝向、手持物和说话者。焦点人物保持在画面中间三分之二。让角色说话时再设置 `speaker`。需要角色交接物品时，切镜两侧分别核对持有者。演员靠前时增大 Z，避免花盆、栏杆挡住脸。
4. 在 `scenes` 创建或复用场景，修改天气、照明和道具。对于现有组件无法表达的世界与角色，在 `theatre.js`、`cast.js` 增加绘制逻辑和 `script.js` 选项。灯塔专用故事另见 `stage.js`。所有姿态和粒子按时间求值，确保可后退逐帧检查。
5. 执行 `node render.mjs draft.json shots.png 162 --edges`，检查每个镜头初段、中段和末段。调整物体遮挡、字幕留白、主体进出画面时机。局部修改可用 `--shot 4` 单独渲染，或在 PNG 输出时用 `--still 90` 精确定位。
6. 为需要的镜头添加脚步、蒸汽、纸张等环境拟音。用户提供的旁白通过 `--narration voice.wav` 混入，按全片绝对时间对齐。macOS 可使用 `node narrate.mjs draft.json voice.wav Tingting` 做本机试读。最终检查字幕长度和实际听感。
7. `node render.mjs draft.json story.mp4 540` 输出竖屏短片。单镜成片可用 `assemble.mjs` 按顺序拼接。最后执行 `node audit.mjs draft.json story.mp4`，检查帧数、时长、音轨和低变化镜头。剪切点的淡出或有意停顿要结合原剧本判断。
8. 交付可重开的 JSON、预览图、字幕与视频。说明用到了哪些本地旁白文件，便于下次重渲染。
