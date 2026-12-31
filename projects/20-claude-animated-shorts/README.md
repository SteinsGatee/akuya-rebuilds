# 灯岛 · 分镜到动画短片

[下载原创短片《借一颗星》](examples/lighthouse.mp4) · [查看六镜分镜表](examples/lighthouse.json) · [编辑器截图](examples/studio.png) · [给智能体的创作技能](SKILL.md)

小灯匠把口袋里的星星借给了灯塔。一艘小船看见了回家的路。

![从小灯匠举起星星到小船靠岸的六个镜头](examples/storyboard.png)

## 打开工作台

使用 Node.js 22.12+ 和支持 WebGL 2 的浏览器。在本目录运行以下命令，打开终端给出的本地网址。

```sh
npm ci
npm run dev
```

点一行分镜即跳到该镜头中间，改字幕、动作、秒数、场景色调或外套颜色。也可以复制或删除镜头，保存当前帧、分镜 JSON，或者导出 540 × 960 静音 MP4。浏览器导出用 [WebCodecs 和 Mediabunny](https://mediabunny.dev/guide/media-sources#canvassource) 逐帧编码，生成时可取消。系统缺少浏览器 H.264 编码支持时，请用下面的命令行导出。

## 批量生成成片和分镜图

需要 Google Chrome、FFmpeg（含 `libx264`）及系统中文字体，Linux 推荐 `fonts-noto-cjk`。若使用 Playwright 的 Chromium，先执行 `npx playwright install chromium`，再设置 `CHROME_CHANNEL=chromium`。最后一个参数为画面宽度，默认 540，支持 90–2160 间 18 的整数倍。

```sh
node render.mjs examples/lighthouse.json preview.png 306
node render.mjs examples/lighthouse.json film.mp4 540
```

PNG 取每个镜头的中间一帧并排成表格，MP4 按分镜逐帧生成。输出文件须使用新名字。自带样片 18 秒、24 fps、432 帧，字幕已绘入画面。

## 写一份新分镜

复制 [lighthouse.json](examples/lighthouse.json)。顶层字段包括片名 `title`、帧率 `fps`、外套颜色 `coat`、色调 `palette` 和镜头数组 `shots`。色调可以选暮蓝 `dusk`、晨雾 `morning` 或极夜 `polar`。

| 镜头字段 | 含义 |
| --- | --- |
| `seconds` | 秒数乘以帧率，四舍五入到整数帧 |
| `caption` | 最多 36 个字的字幕，空字符串表示无字幕 |
| `from`、`to` | 镜头起止点，各七个数依次为相机位置 XYZ、注视点 XYZ、垂直视野角度。Y 轴朝上 |
| `action` | `wait` 守候、`offer` 捧星、`lift` 放飞、`watch` 仰望、`wave` 招手、`rejoice` 庆祝 |
| `star` | 二元数组标记星星的旅程起止进度。0 时藏在口袋里，0.08 时捧在手心，1 时点亮灯塔 |
| `boat` | 二元数组标记小船起止进度，0 为远海，1 为码头 |

`timeline.js` 负责校验和取样。`stage.js` 里的 Three.js 场景包含关节角色、灯塔、海岛、船只、海面着色器和动态光束。`studio.jsx` 用 [Remotion Player](https://www.remotion.dev/docs/player/player) 预览。浏览器和命令行导出共用同一套按帧取样的三维场景。JSON 可以改编海岛故事，换成别的场景或角色时需要修改建模函数。

## 验证和来源

`sh test.sh` 检查分镜边界、示例视频、实渲染的短版 MP4 和 PNG，随后通过浏览器测试播放、编辑、复制、删除、触屏和导出。有 H.264 编码器时会再核查浏览器导出的短片。`npm run build` 可构建静态工作台。

按 [claude-animated-shorts](https://github.com/mromidev/claude-animated-shorts) 的分镜创作思路独立制作，人物、故事和场景均为原创。界面使用 GSAP、Lenis 和改编自 [React Bits](https://reactbits.dev/animations/animated-content) 的入场组件，见[组件许可](REACT-BITS-LICENSE.txt)及 [Remotion 许可](https://www.remotion.dev/license)。
