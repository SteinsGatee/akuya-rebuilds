import { frame, getEffect, SIZE, palettes } from './index.js'

export function createFrame(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new Error('缓冲区尺寸无效')
  const count = width * height
  return { width, height, pixels: new Uint8ClampedArray(count * 4), light: new Float32Array(count * 3) }
}
export function clearFrame(target) {
  target.pixels.fill(0)
  target.light.fill(0)
  return target
}

function blend(dst, offset, src, index, opacity) {
  const source = (src[index + 3] / 255) * opacity
  if (!source) return
  const under = (dst[offset + 3] / 255) * (1 - source)
  const alpha = source + under
  for (let k = 0; k < 3; k++) dst[offset + k] = (src[index + k] * source + dst[offset + k] * under) / alpha
  dst[offset + 3] = alpha * 255
}

export function addLight(target, x, y, radius, color, strength = 1) {
  const { width, height, light } = target
  for (let j = Math.max(0, Math.floor(y - radius)); j < Math.min(height, Math.ceil(y + radius)); j++) {
    for (let i = Math.max(0, Math.floor(x - radius)); i < Math.min(width, Math.ceil(x + radius)); i++) {
      const d = Math.max(0, 1 - ((i - x) ** 2 + (j - y) ** 2) / (radius * radius))
      const power = d * d * strength
      const k = (j * width + i) * 3
      for (let c = 0; c < 3; c++) light[k + c] += color[c] * power
    }
  }
}

export function composite(target, out = new Uint8ClampedArray(target.pixels.length), bg = null) {
  const { pixels, light } = target
  if (out.length !== pixels.length) throw new Error('输出缓冲区与画面尺寸不一致')
  for (let i = 0, j = 0; i < out.length; i += 4, j += 3) {
    const a = pixels[i + 3] / 255,
      below = bg ? ((bg[3] ?? 255) / 255) * (1 - a) : 0
    const alpha = Math.max(a + below, Math.min(1, Math.max(light[j], light[j + 1], light[j + 2]) / 255))
    out[i + 3] = alpha * 255
    for (let c = 0; c < 3; c++)
      out[i + c] = alpha === 0 ? 0 : (pixels[i + c] * a + (bg?.[c] || 0) * below + light[j + c]) / alpha
  }
  return out
}

export function blit(
  target,
  src,
  w,
  h,
  { x, y, scale = 1, angle = 0, opacity = 1, pivot = [w / 2, h / 2], flip = false } = {},
) {
  const radians = (angle * Math.PI) / 180,
    ca = Math.cos(radians),
    sa = Math.sin(radians)
  const { width, height, pixels } = target
  const half = Math.ceil(
    scale * Math.hypot(Math.max(pivot[0], w - pivot[0]), Math.max(pivot[1], h - pivot[1])),
  )
  for (let j = Math.max(0, Math.floor(y) - half); j < Math.min(height, Math.ceil(y) + half); j++) {
    for (let i = Math.max(0, Math.floor(x) - half); i < Math.min(width, Math.ceil(x) + half); i++) {
      const dx = (i + 0.5 - x) / scale,
        dy = (j + 0.5 - y) / scale
      const u = Math.floor(pivot[0] + (ca * dx + sa * dy) * (flip ? -1 : 1))
      const v = Math.floor(pivot[1] - sa * dx + ca * dy)
      if (u < 0 || u >= w || v < 0 || v >= h) continue
      blend(pixels, (j * width + i) * 4, src, (v * w + u) * 4, opacity)
    }
  }
}

export function emit(target, id, index, options) {
  const { palette, seed = 1, light = 0, scale = 1, x, y, opacity = 1 } = options
  const pixels = frame(id, index, { seed, palette })
  blit(target, pixels, SIZE, SIZE, options)
  if (light > 0) {
    const choices = Array.isArray(palette) ? palette : palettes[palette || getEffect(id).palette]
    const rgb = parseInt(choices[2].replace('#', ''), 16)
    addLight(target, x, y, 21 * scale, [rgb >> 16, (rgb >> 8) & 255, rgb & 255], light * opacity * 0.59)
  }
}

export function createFx(effect, options = {}) {
  const id = typeof effect === 'string' ? effect : effect.id
  const definition = getEffect(id)
  const state = { layer: 'front', rate: 1, loop: true, ...options }
  if (!Number.isFinite(state.rate) || state.rate <= 0) throw new Error('播放速率必须大于 0')
  let seconds = 0
  return {
    state,
    get done() {
      return !state.loop && seconds * definition.fps * state.rate >= definition.frames
    },
    get index() {
      return Math.floor(seconds * definition.fps * state.rate) % definition.frames
    },
    update(dt) {
      if (!Number.isFinite(dt) || dt < 0) throw new Error('帧间隔以秒为单位')
      seconds += dt
    },
    seek(index) {
      seconds = Math.max(0, index) / (definition.fps * state.rate)
    },
    draw(target, pass = 'front') {
      if (this.done || pass !== state.layer) return
      emit(target, id, this.index, { x: target.width / 2, y: target.height / 2, ...state })
    },
  }
}
