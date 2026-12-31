import { frame, getEffect, SIZE } from './index.js'
import { bake, createAct } from './composition.js'

// An Aseprite-style frame array keeps pivots and integer millisecond durations.
// Alternating floor/ceil delays avoid accumulating a 1 ms error on every frame.
export function atlas(sheet, base) {
  const { id, width, height, fps, tiles, columns, loop, pivot, act } = sheet.meta
  const w = tiles[0].w,
    h = tiles[0].h
  const [x, y] = pivot || [w / 2, h / 2]
  return {
    ...sheet.meta,
    frames: tiles.map((frame, i) => ({
      filename: id + '-' + String(i).padStart(3, '0'),
      frame,
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w, h },
      sourceSize: { w, h },
      pivot: { x: x / w, y: y / h },
      duration: Math.round(((i + 1) * 1000) / fps) - Math.round((i * 1000) / fps),
    })),
    meta: {
      app: 'Ember FX',
      version: '2',
      image: base + '.png',
      format: 'RGBA8888',
      size: { w: width, h: height },
      scale: '1',
      frameTags: [{ name: id, from: 0, to: tiles.length - 1, direction: 'forward' }],
      pixelfx: { fps, loop: loop ?? true, columns: columns || width / w, pivot: { x, y }, act },
    },
  }
}

export function sourceFor(id, opts = {}) {
  if (typeof id === 'object') {
    const act = createAct(id)
    return { ...act.spec, render: (i, bg) => act.pixels(i, bg), sheet: (columns) => bake(id, columns) }
  }
  const fx = getEffect(id)
  return {
    ...fx,
    width: SIZE,
    height: SIZE,
    loop: true,
    render(i, bg) {
      const pixels = frame(id, i, opts)
      if (bg) for (let j = 0; j < pixels.length; j += 4) if (!pixels[j + 3]) pixels.set(bg, j)
      return pixels
    },
  }
}

export async function gif(source, scale = 3) {
  if (!Number.isInteger(scale) || scale < 1 || scale > 8) throw new Error('GIF 放大倍数为 1–8 的整数')
  const module = await import('gifenc')
  const { GIFEncoder, quantize, applyPalette } = module.default?.GIFEncoder ? module.default : module
  const encoder = GIFEncoder()
  const width = source.width * scale,
    height = source.height * scale
  for (let i = 0; i < source.frames; i++) {
    const data = source.render(i, [23, 22, 44, 255])
    const palette = quantize(data, 128)
    const mapped = applyPalette(data, palette)
    const indices = new Uint8Array(width * height)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        indices[y * width + x] = mapped[Math.floor(y / scale) * source.width + Math.floor(x / scale)]
    const delay = (Math.round(((i + 1) * 100) / source.fps) - Math.round((i * 100) / source.fps)) * 10
    encoder.writeFrame(indices, width, height, { palette, delay, repeat: source.loop ? 0 : -1 })
  }
  encoder.finish()
  return encoder.bytes()
}

function difference(a, b) {
  let total = 0
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i])
  return total / (255 * a.length)
}
export function audit(source) {
  let start,
    last,
    delta = 0,
    reproducible = true,
    blank = 0,
    border = 0,
    maximum = 0,
    changes = 0
  const { width, height, frames } = source
  for (let i = 0; i < frames; i++) {
    const begin = performance.now()
    const data = source.render(i)
    maximum = Math.max(maximum, performance.now() - begin)
    if (difference(data, source.render(i))) reproducible = false
    let visible = false,
      edge = false
    for (let j = 3; j < data.length; j += 4)
      if (data[j]) {
        visible = true
        const x = Math.floor(j / 4) % width,
          y = Math.floor(j / 4 / width)
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = true
      }
    if (!visible) blank++
    if (edge) border++
    if (last) {
      const d = difference(data, last)
      delta += d
      if (d) changes++
    } else start = data
    last = data
  }
  return {
    frames,
    changes,
    blank,
    border,
    reproducible,
    seamRatio: delta ? +(difference(last, start) / (delta / (frames - 1))).toFixed(2) : 0,
    slowestMs: +maximum.toFixed(3),
  }
}
