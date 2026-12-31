import { raster, SIZE } from './raster.js'
import { elements } from './fx/elements.js'
import { world } from './fx/world.js'
import { combat } from './fx/combat.js'
import { objects } from './fx/objects.js'
import { interfaceFx } from './fx/interface.js'

export { SIZE }
export const palettes = {
  熔岩: ['57172e', 'ba3142', 'ff6a33', 'ffbc46', 'fffbd0', 'e88daf'],
  海盐: ['123362', '13628c', '18afce', '64f3e3', 'fbffff', 'faaf7a'],
  林间: ['143944', '177354', '4bca69', 'b5f874', 'fffbd1', 'ff9ca2'],
  极光: ['372763', '6542b3', '9b72fc', 'e6adff', 'ffffff', '80f8df'],
  柠檬: ['4e3232', 'b9602d', 'e8a333', 'ffdc61', 'fffce4', '80f5dc'],
  樱桃: ['561f51', 'a82d66', 'ec5084', 'ffa5b6', 'fff8df', 'a1ffed'],
  铂金: ['182441', '485777', '859abb', 'c0d4e9', 'fffcec', 'ffab5a'],
}
const library = new Map()
export function register({ id, name, category, palette, draw, frames = 24, fps = 18 }) {
  if (library.has(id) || !id || typeof draw !== 'function' || !palettes[palette])
    throw new Error('特效编号重复或定义不完整 ' + id)
  library.set(id, Object.freeze({ id, name, category, palette, draw, frames, fps }))
}
function group(category, palette, recipes) {
  for (const [id, name, draw, color, frames, fps] of recipes)
    register({ id, name, category, palette: color || palette, draw, frames, fps })
}
for (const collection of [elements, world, combat, objects, interfaceFx]) collection(group)
export const catalog = () => [...library.values()]
export function getEffect(id) {
  const effect = library.get(id)
  if (!effect) throw new Error('找不到特效 ' + id)
  return effect
}

const colors = new Map()
function rgba(palette) {
  const list = typeof palette === 'string' ? palettes[palette] : palette
  if (!Array.isArray(list) || list.length !== 6 || !list.every((c) => /^#?[\da-f]{6}$/i.test(c)))
    throw new Error('调色板需要 6 种十六进制颜色')
  const key = list.join(',')
  if (!colors.has(key))
    colors.set(key, [
      [0, 0, 0, 0],
      ...list.map((c) => {
        const value = parseInt(c.replace('#', ''), 16)
        return [value >> 16, (value >> 8) & 255, value & 255, 255]
      }),
    ])
  return colors.get(key)
}

// All samples are pure functions of id, frame index and options, including reverse playback.
export function frame(id, index, { palette, flip = false, seed = 1 } = {}) {
  const fx = getEffect(id)
  if (!Number.isFinite(index) || !Number.isInteger(seed)) throw new Error('无效帧序或种子')
  const f = ((Math.floor(index) % fx.frames) + fx.frames) % fx.frames
  const g = raster(seed)
  fx.draw(g, f / fx.frames, f)
  const colors = rgba(palette || fx.palette)
  const result = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let j = 0; j < g.pixels.length; j++) {
    if (g.pixels[j] === 0) continue
    const dest = flip ? j - 2 * (j % SIZE) + SIZE - 1 : j
    result.set(colors[g.pixels[j]], dest * 4)
  }
  return result
}

export function paint(ctx, id, index, options, x = 0, y = 0) {
  ctx.putImageData(new ImageData(frame(id, index, options), SIZE, SIZE), x, y)
}

export function spriteSheet(id, options, columns = 6) {
  const { frames, fps } = getEffect(id)
  if (!Number.isInteger(columns) || columns < 1 || columns > frames) throw new Error('无效列数')
  const width = SIZE * columns,
    height = SIZE * Math.ceil(frames / columns)
  const pixels = new Uint8ClampedArray(width * height * 4)
  const tiles = []
  for (let f = 0; f < frames; f++) {
    const x = (f % columns) * SIZE,
      y = Math.floor(f / columns) * SIZE
    const data = frame(id, f, options)
    for (let j = 0; j < SIZE; j++)
      pixels.set(data.subarray(j * SIZE * 4, (j + 1) * SIZE * 4), ((y + j) * width + x) * 4)
    tiles.push({ x, y, w: SIZE, h: SIZE })
  }
  return { width, height, pixels, meta: { id, width, height, fps, tiles } }
}
