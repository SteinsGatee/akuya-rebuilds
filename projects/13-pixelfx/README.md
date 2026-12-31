# 焰点 · 244 种原创像素特效与 12 套动作

每个效果独立绘制，24 帧、透明背景。网页可把多种效果按时间叠加，绑到手、脚、头部或目标身上，再导出图集和动作数据。

[看图鉴](examples/gallery.png) · [打开编排器截图](examples/composer.png) · [双月斩 MP4](examples/combo.mp4) · [透明图集](examples/combo.png) · [动作帧表](examples/combo.json) · [霜花阵配方](examples/ice.fx.json)

![双月斩](examples/combo.gif)

## 在浏览器里编排

本目录需要 Node.js 22.12+。

```sh
npm ci
npm run dev
```

1. 打开终端显示的地址，按名称或编号搜索。可以暂停、逐帧翻看、左右镜像，点六个色块改色。系统启用「减少动态效果」时默认暂停。
2. 点「编排动作与图层」，选择「霜花阵」。时间轴里的四层分别是施法、飞行、命中和冰山。拖动滑杆看落点。也可以从当前素材开始，自己加层。
3. 调整开始帧和结束帧、前后遮挡、锚点、起终位置、旋转角度、发光与不透明度。开始帧计入，结束帧不计入。绑定手部后，坐标以手为原点。
4. 在需要停顿的位置点「在此帧命中」。目标会后退，镜头按命中参数短震。点「检查」看哪些帧接触边界，首尾变化是否偏大。点「配方 JSON」保留可编辑工程。
5. 「导出图集 ZIP」包含透明 PNG、Aseprite 风格帧表、配方三份文件。「动图 GIF」适合直接预览，使用深色底。`npm run build` 生成静态站。

## 从命令行批量导出

```sh
node export.mjs --list
node export.mjs --moves
node export.mjs hearth fire
node export.mjs planet orbit 海盐 --flip --columns 8
node export.mjs --group 焰火 effects
node export.mjs --all sheets
node export.mjs duo-slash combo --gif --mp4
node export.mjs --act jelly jelly-attack
node export.mjs --new rime custom.fx.json
node export.mjs custom.fx.json my-ice --gif
node export.mjs --all --check
```

PNG、JSON、检查和运行时只需 Node。GIF 需要安装 npm 依赖，MP4 需要 FFmpeg 和 `libx264`。`--new` 使用新文件名，其他导出覆盖同名成品。图集第一帧位于左上角，优先横向读取。常规效果默认每行 6 格，动作配方每行 7 格。

帧表保留 `tiles`，另有逐帧 `frames`、`duration` 毫秒、`pivot`、`meta.image`、`meta.frameTags`。`meta.pixelfx` 补充帧率、循环信息、列数与锚点，动作配方另带命中时间、停顿、震动和命中时的关节坐标。可根据这些字段接入游戏引擎。项目不要求把预览角色一起放进游戏。

## 放进自己的画面

复制 `index.js`、`raster.js`、`runtime.js` 与 `fx/`。用 `frame('hearth', 7)` 取得单帧 RGBA，或用 `spriteSheet('coin')` 取得整张图。多层画面用下面的接口。

```js
import {createFrame, clearFrame, createFx, composite} from './runtime.js'
const target = createFrame(160, 90)
const fire = createFx('hearth', {x:80, y:57, layer:'back', light:.7, seed:42})
const shield = createFx('bubble-ward', {x:80, y:44, angle:10, flip:true})
const screen = document.querySelector('canvas')
screen.width = 160
screen.height = 90
const ctx = screen.getContext('2d')
let last = 0
function draw(ms) {
  const dt = last ? (ms - last) / 1000 : 0
  last = ms
  clearFrame(target)
  fire.update(dt)
  shield.update(dt)
  fire.draw(target, 'back')
  // 这里可以把自己的角色写到 target.pixels。
  shield.draw(target, 'front')
  ctx.putImageData(new ImageData(composite(target), 160, 90), 0, 0)
  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
```

角色动作另需 `actor.js` 和 `composition.js`。`createAct('duo-slash')` 创建双月斩，`update(dt)` 以秒推进，`seek(frame)` 精确定位。`draw(target,{body:false,target:false})` 只绘制特效。`joints` 给出当前手、肘、胸、头、腿等关节坐标，`shake` 给出画面偏移。`posedParts` 能分别取得前臂、身体和背后肢体的像素。自定义绘图可以用 `register`，见 [SKILL.md](SKILL.md)。

## 目录与验证

![代表效果](examples/montage.png)

| 文件 | 分类 | 条数 |
| --- | --- | ---: |
| [elements](fx/elements.js) | 焰火、水与冰、电流 | 48 |
| [world](fx/world.js) | 天气、草木、星空 | 48 |
| [combat](fx/combat.js) | 冲击、兵器、法术 | 48 |
| [objects](fx/objects.js) | 小动物、拾取、机械 | 48 |
| [interface](fx/interface.js) | 表情、转场、身法 | 52 |

按 [pixelfx 2026-11-12 的公开说明](https://github.com/patch-gg/pixelfx/tree/5294518ce7c72e48b6100a744596e0acf57f2826#readme) 独立创作。

| 上游场景 | 本次补齐 | 当前范围 |
| --- | --- | --- |
| 游戏集成 | 前后分层、旋转、缩放、发光、按秒播放、单次结束 | 本版的编号、配色与调用接口独立设计 |
| 角色表演 | 12 套专门编排的动作、关节锚点、蓄力、停顿和目标反应 | 其余 244 种都可套用通用施法动作。未逐像素映射整套自定义角色皮肤 |
| 导出和创作 | 全库与分类导出、图层编排、GIF、MP4、Aseprite 风格 JSON、逐帧检查 | 未连接 Patch 发布，也未逐款核对第三方引擎导入器 |

`sh test.sh` 构建生产站并检查原始 5,856 帧。另把 244 张序列图及配套帧表写入临时目录，校验 12 套动作的停顿和目标反应，通过手机触控测试编排、配方往返与 ZIP 下载。需 FFmpeg、ffprobe 和系统 Google Chrome。若使用 Playwright 的 Chromium，先执行 `npx playwright install chromium`，再执行 `CHROME_CHANNEL=chromium sh test.sh`。

界面使用 React、GSAP、Lenis 和改编自 [React Bits](https://reactbits.dev/animations/animated-content) 的入场组件，见[组件许可](REACT-BITS-LICENSE.txt)。
