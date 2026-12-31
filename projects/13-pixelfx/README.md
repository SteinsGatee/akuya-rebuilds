# 焰点 · 像素特效图鉴

244 种可编程动画，分 15 类。每种都有单独绘制逻辑、24 帧和透明背景。浏览器可以逐帧看、改六种颜色、左右镜像，再下载 PNG 和 JSON。命令行与游戏运行时也能直接用。

![24 个示例](examples/montage.png)

[预览图库](examples/gallery.png) · [篝火序列图](examples/hearth.png) · [配套帧表](examples/hearth.json) · [创作技能](SKILL.md)

## 打开图库

需要 Node.js 22.12+。

```sh
npm ci
npm run dev
```

打开终端显示的本机地址。搜“环星”或 `planet`，点击预览，暂停后用滑杆或左右按钮逐帧检查。手机轻点缩略图会跳到编辑区。系统打开「减少动态效果」后，初始画面暂停。`npm run build` 生成可独立托管的 `dist/`。

## 直接导出

图像生成核心没有第三方依赖。以下命令在本目录执行，已有同名文件会被覆盖。

```sh
node export.mjs --list
node export.mjs hearth fire
node export.mjs planet moon 海盐
```

第二条写出 `fire.png` 和 `fire.json`。每格 48 × 48 像素，先横向读六格，再到下一行。每秒播放 18 帧。使用最近邻采样能保持像素边缘清晰。

## 放进游戏

复制 `index.js`、`raster.js` 和 `fx/`。`paint` 直接覆盖目标区域，叠到已有背景上时先画到临时画布，再调用 `drawImage`。

```js
import {getEffect, paint, SIZE} from './index.js'

const fx = getEffect('hearth')
const scratch = document.createElement('canvas')
scratch.width = scratch.height = SIZE
const ctx = scratch.getContext('2d')
const screen = document.querySelector('canvas').getContext('2d')

function draw(ms) {
  paint(ctx, fx.id, Math.floor(ms * fx.fps / 1000), {seed: 23, flip: true})
  screen.clearRect(0, 0, screen.canvas.width, screen.canvas.height)
  screen.imageSmoothingEnabled = false
  screen.drawImage(scratch, 0, 0, 144, 144)
  requestAnimationFrame(draw)
}
requestAnimationFrame(draw)
```

- `catalog()` 列出编号、名称、分类、帧数、速度、调色板和绘制函数。
- `frame(id, index, options)` 返回 RGBA 字节。序号从 0 开始，超范围循环。`palette` 可用预设名或六个十六进制色值数组。`seed` 只影响使用随机粒子的动画。
- `spriteSheet(id, options, columns)` 返回 `width`、`height`、`pixels` 和 `meta`。`meta.tiles` 是逐帧坐标。
- `register` 支持新增自己的特效。示例见 [SKILL.md](SKILL.md)。

| 文件 | 分类 | 条数 |
| --- | --- | ---: |
| [elements](fx/elements.js) | 焰火、水与冰、电流 | 48 |
| [world](fx/world.js) | 天气、草木、星空 | 48 |
| [combat](fx/combat.js) | 冲击、兵器、法术 | 48 |
| [objects](fx/objects.js) | 小动物、拾取、机械 | 48 |
| [interface](fx/interface.js) | 表情、转场、身法 | 52 |

## 验证和来源

`sh test.sh` 会构建网页，逐个绘制 5,856 帧，检查帧序、动画重复、镜像和图集，再由 Playwright 用桌面键盘及手机触摸测试搜索、调色、下载。默认启动系统 Google Chrome。使用 Playwright 自带浏览器时先执行 `npx playwright install chromium`，再执行 `CHROME_CHANNEL=chromium sh test.sh`。

按 [pixelfx](https://github.com/patch-gg/pixelfx) 的可编程特效思路独立绘制，编号、内容和接口以本库为准。界面使用 React、GSAP、Lenis，入场组件改编自 [React Bits AnimatedContent](https://reactbits.dev/animations/animated-content)，见[组件许可](REACT-BITS-LICENSE.txt)。
