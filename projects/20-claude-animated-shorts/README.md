# 灯岛 · 从故事到竖屏短片

[观看《春天的回执》](examples/spring.mp4) · [看 14 镜分镜图](examples/spring.jpg) · [原始剧本](examples/spring.txt) · [最终工程](examples/spring.json) · [字幕](examples/spring.srt) · [逐镜检查结果](examples/spring-check.json)

末班车带来一件寄给春天的包裹。小邮差翻过雪谷、找到灯市、打开温室，终于收到了回信。这部原创样片由 4 个角色、5 套布景和 14 个镜头组成。56 秒，24 fps，1,344 帧，含环境拟音。仓库中的预览版压缩到 360 × 640，可以从工程重新渲染高分辨率版本。

![角色和场景编辑](examples/studio.png)

另有 18 秒的原创[《借一颗星》](examples/lighthouse.mp4)，使用独立的三维灯塔、小船和机械小灯匠。可下载[灯塔分镜](examples/lighthouse.json)或查看[六张静帧](examples/storyboard.png)。

## 打开工作台

使用 Node.js 22.12+、支持 WebGL 2 的浏览器。在本目录运行以下命令，打开终端给出的地址。

```sh
npm ci
npm run dev
```

1. 点「写剧本」，输入几句故事，或选择「逐镜样例」。点「生成分镜」后会替换当前内容，想保留的版本先保存 JSON。也可选现有影片或从空白舞台开始。
2. 在分镜列表中点一行，预览会跳至该镜中间。可以改字幕、秒数、镜头顺序，也能复制或删除。拖动时间轴检查过渡。
3. 打开「演员」，为每个角色选造型、外套、手持物、动作、朝向、起点与终点。点「新角色」创建后用「本镜出场」安排入镜。同一个角色的造型在整片同步，动作属于当前镜头。
4. 打开「布景」，选环境、时间、天气。可以增加道具，分别指定起点、终点、颜色和大小。同一场景复用布置。需要独立段落时点「新场景」。
5. 打开「摄影」，用预设或逐个设置相机、注视点、视角、虚化和转场。画面背景与角色可分层渲染，方便突出表情。
6. 「拟音」为每一镜设置环境声。导入自己的完整旁白后，会自动压低讲话时的环境音。旁白不写入 JSON，重新打开工程时需要再选音频。勾选「静音」会关闭全部声音。
7. 可保存当前帧 PNG、SRT、可重开的 JSON 或 540 × 960 的 MP4。浏览器版使用 [Mediabunny](https://mediabunny.dev/guide/media-sources#canvassource)，需 H.264 编码器，有声导出另需 Opus。命令行可直接生成 H.264 + AAC。

## 从纯文字开始

```text
# 晚班车
@阿白 白兔 #267791
@栗子 赤狐 #215b55
车站 | 4 | 远景 | 阿白 走路 包裹 | 蒸汽 | 阿白来到松果站。
灯市 | 4 | 中景 | 栗子 挥手，阿白 递出 信封 | 纸张 | “信送到了！”
```

每行分别写场景、秒数、景别、演员、拟音和字幕。角色可省略动作和道具，多个演员用逗号分隔。普通段落可省略竖线，工作台按句子切镜，用词语匹配环境和动作。完整列表在 [script.js](script.js)。

| 可选项 | 内容 |
| --- | --- |
| 人物 | 白兔、赤狐、小熊、青鸟、田鼠、机器人 |
| 布景 | 车站、雪谷、灯市、温室、空场 |
| 表演 | 等待、走路、奔跑、挥手、仰望、递出、跳跃、指路、弯腰、浇水 |
| 景别 | 远景、中景、近景、低角度、侧移、俯拍 |
| 手持物 | 空手、包裹、信封、花盆、提灯、水壶 |
| 拟音 | 静音、脚步、开门、蒸汽、风声、纸张、水滴、车轮、市集 |

## 本地渲染

需要 Google Chrome、FFmpeg、ffprobe 和中文字体，Linux 推荐 `fonts-noto-cjk`。也可执行 `npx playwright install chromium` 并设置 `CHROME_CHANNEL=chromium`。下列输出文件使用新名字，宽度为 90–2160 之间 18 的整数倍，默认 540。

```sh
node draft.mjs examples/spring.txt draft.json
node render.mjs draft.json review.png 180 --edges
node render.mjs examples/spring.json cover.png 540 --still 891
node render.mjs examples/spring.json short.mp4 1080
node audit.mjs examples/spring.json short.mp4
```

`draft.mjs` 生成初稿。示例工程在初稿之上做了镜头调整、人物走位、昼夜切换、列车移动和开花等处理。输出 PNG 时默认抽每镜的中间帧。`--edges` 再抽每镜约 10% 和 90% 位置。`--still` 是从 0 开始的全片帧号，`--shot` 是从 1 开始的镜头编号。

```sh
node render.mjs examples/spring.json shot4.mp4 540 --shot 4
node render.mjs examples/spring.json voiced.mp4 540 --narration narration.wav
node render.mjs examples/spring.json quiet.mp4 540 --silent
```

旁白从全片开头对齐，超出成片的部分会被剪掉。macOS 可以用本机已安装的系统语音做定时试读。`node narrate.mjs examples/spring.json narration.wav Tingting` 会按每镜时长排列对白，过长会指出需要调整的镜头。也可直接使用录音。

分镜独立渲染后，可按顺序交给 `node assemble.mjs 剧本.json 成片.mp4 镜头1.mp4 镜头2.mp4`。每个镜头各给一个文件。合并前检查帧数、尺寸、帧率与音轨是否一致。`audit.mjs` 解码全片，逐镜统计低变化帧、近乎纯色帧及相邻帧亮度差异，标记需要人工复看的镜头。

## 分镜字段

- 通用工程包含片名 `title`、帧率 `fps`、角色表 `cast`、场景表 `scenes` 和镜头数组 `shots`。每个角色和场景靠独立的 `id` 复用。每镜最多八名角色。
- 每镜 `from`、`to` 各有七个数，依次是相机 XYZ、注视点 XYZ 和垂直视野角度。Y 轴向上。`actors` 内每个角色另有三维起止位置、动作和朝向。
- `props` 是场景中的自定义道具，可选择基本几何体、松树、路灯、木箱、花丛、长椅、旗帜和花盆。`train` 控制列车的起止横坐标，`growth` 控制温室花朵的起止大小。
- 灯塔专用工程保留 `star` 和 `boat` 两条 0–1 进度轨，以及小灯匠、灯室与航船动作。通用工程使用角色、场景和动作轨替代这两条专用轨。

## 与上游对照

按 [claude-animated-shorts 公开工作流](https://github.com/mromidev/claude-animated-shorts/tree/e3b817b6afc6cd413466d43f11ba31209e034bbf#readme) 独立制作。两个故事、人物、场景和拟音都在本项目生成。

| 上游场景 | 本次补齐 | 当前范围 |
| --- | --- | --- |
| 脚本到约一分钟短片 | 文本分镜、多人角色表、可复用的实景与空白舞台、全程可视编辑 | 纯文字解析采用本地规则。新增造型和复杂建筑需改建模代码 |
| 2D 角色与 3D 城镇 | 实时绘制手脚、表情、衣物与道具，结合 Three.js 的建筑、天气、镜头路径、景深和转场 | 角色按镜头转向，虚化为分层处理 |
| 音轨 | 逐镜环境拟音、导入旁白、讲话时压低背景声、macOS 定时试读 | 样片使用原创环境声，无配乐和预录人声 |
| 逐镜质检 | 分镜图、切点抽查、单镜重渲染、拼接、全片解码检查 | 使用 [Remotion Player](https://www.remotion.dev/docs/player/player) 预览，浏览器与命令行共用按帧绘制的三维场景 |

## 验证

`sh test.sh` 构建生产界面，核对两部样片，实渲染短版、单帧、分镜图和独立镜头，混入测试音轨后重新拼接，操作手机编辑器修改角色、布景、道具、镜头、拟音并导出。支持对应编码器时也会检查浏览器下载的 MP4。`npm run build` 生成静态工作台。

[创作技能](SKILL.md) · [组件许可](REACT-BITS-LICENSE.txt) · [Remotion 许可](https://www.remotion.dev/license)。界面使用 React、GSAP、Lenis 和改编自 [React Bits](https://reactbits.dev/animations/animated-content) 的入场组件。
