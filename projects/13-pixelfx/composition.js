import { getEffect, palettes } from './index.js'
import { clearFrame, createFrame, composite, emit } from './runtime.js'
import { body, staging } from './actor.js'

export const anchors = ['stage', 'head', 'hand', 'foot', 'chest', 'target']
export function layer(id, start = 0, end = 24, options = {}) {
  return {
    id,
    start,
    end,
    anchor: 'stage',
    pass: 'front',
    x: 48,
    y: 30,
    scale: 1,
    angle: 0,
    opacity: 1,
    light: 0,
    seed: 1,
    flip: false,
    repeat: false,
    ...options,
  }
}
export function recipe(id = 'hearth', options = {}) {
  const fx = getEffect(id)
  return {
    name: id,
    width: 96,
    height: 64,
    frames: fx.frames,
    fps: fx.fps,
    loop: true,
    actor: false,
    target: false,
    action: 'cast',
    hits: [],
    layers: [layer(id, 0, fx.frames, { x: 48, y: 32, ...options })],
  }
}

const hitLayer = (id, at, opts = {}) =>
  layer(id, at, Math.min(at + 13, 42), { anchor: 'target', x: 0, y: 0, scale: 0.8, light: 0.7, ...opts })
const hand = (id, a, b, opts = {}) =>
  layer(id, a, b, { anchor: 'hand', x: 1, y: 0, scale: 0.66, light: 0.6, ...opts })
const travel = (id, a, b, opts = {}) =>
  layer(id, a, b, { x: 32, y: 30, toX: 73, toY: 31, scale: 0.72, light: 0.6, ...opts })
const base = (id, a, b, opts = {}) => layer(id, a, b, { x: 48, y: 34, pass: 'back', scale: 1.12, ...opts })
function sequence(name, action, impacts, layers) {
  return {
    name,
    action,
    width: 96,
    height: 64,
    frames: 42,
    fps: 24,
    loop: true,
    actor: true,
    target: true,
    hits: impacts.map((at) => ({ at, freeze: 3, shake: 2, push: 7 })),
    layers,
  }
}
export const moves = {
  'duo-slash': sequence(
    '双月斩',
    'sweep',
    [12, 25],
    [
      hand('charge', 2, 11),
      base('arc-blade', 7, 19, { pass: 'front', angle: 25 }),
      hitLayer('sparkhit', 12),
      base('cross-blade', 20, 30, { x: 55, pass: 'front' }),
      hitLayer('shatter', 25),
    ],
  ),
  'meteor-anvil': sequence(
    '陨铁锤',
    'vault',
    [17],
    [
      base('gust', 3, 16, { x: 22 }),
      hand('hammer', 7, 21, { scale: 1.03 }),
      hitLayer('stomp', 16, { y: 8, scale: 1.2 }),
      hitLayer('crater', 18),
    ],
  ),
  rime: sequence(
    '霜花阵',
    'cast',
    [19],
    [
      hand('snowflake', 2, 12),
      travel('shard', 9, 20, { angle: 90 }),
      hitLayer('freeze', 18),
      hitLayer('glacier', 21, { pass: 'back', scale: 1.15 }),
    ],
  ),
  stormcall: sequence(
    '雷鸣',
    'cast',
    [14, 27],
    [
      hand('plasma', 2, 14),
      base('storm', 7, 35, { x: 71, y: 14 }),
      hitLayer('thunder', 13, { y: -10 }),
      hitLayer('thunder', 26, { y: -10, flip: true }),
      hitLayer('charge', 29),
    ],
  ),
  'flare-run': sequence(
    '突焰',
    'dash',
    [13],
    [
      base('jet', 5, 18, { x: 23, flip: true }),
      hand('firefall', 6, 16),
      hitLayer('boom', 13),
      hitLayer('ember', 22, { y: 6 }),
    ],
  ),
  'night-arrow': sequence(
    '夜弓',
    'cast',
    [18],
    [
      hand('bow', 2, 13),
      travel('arrow', 10, 19, { toX: 61 }),
      hitLayer('shatter', 18),
      hitLayer('sparkler', 19, { scale: 0.6 }),
    ],
  ),
  'rising-tide': sequence(
    '叠浪',
    'sweep',
    [15, 23],
    [
      base('tide', 4, 32, { y: 43, scale: 1.7 }),
      travel('swirl', 8, 22),
      hitLayer('splash', 13),
      hitLayer('geyser', 21, { scale: 1.1 }),
    ],
  ),
  'leaf-step': sequence(
    '踏青',
    'vault',
    [16],
    [
      base('tumble', 0, 33, { x: 38, scale: 1.35 }),
      layer('bloom', 5, 17, { anchor: 'foot', x: 1, y: -4, scale: 0.63 }),
      hitLayer('thorn', 15, { angle: -20 }),
      hitLayer('petals', 17, { scale: 1.31 }),
    ],
  ),
  'solar-cross': sequence(
    '日轮',
    'sweep',
    [11, 20, 30],
    [
      hand('sun', 3, 13),
      base('sickle', 6, 27, { x: 52, pass: 'front' }),
      hitLayer('shock', 10),
      hitLayer('boom', 20),
      hitLayer('supernova', 29),
    ],
  ),
  'warp-step': sequence(
    '移形',
    'dash',
    [21],
    [
      base('gate', 0, 21, { x: 22 }),
      base('warp', 9, 23, { x: 52, scale: 1.45 }),
      hand('claw', 16, 26),
      hitLayer('glitch', 21),
      hitLayer('dissolve', 23, { scale: 0.61 }),
    ],
  ),
  'meteor-rain': sequence(
    '星陨',
    'cast',
    [16, 24],
    [
      base('comet', 1, 18, { x: 70, y: 18, scale: 1.43 }),
      hitLayer('meteor', 10, { y: -4, scale: 1 }),
      hitLayer('stone', 16),
      hitLayer('wheelburst', 24),
    ],
  ),
  'magnet-wave': sequence(
    '脉冲场',
    'cast',
    [18],
    [
      hand('magnet', 1, 10),
      travel('laser', 8, 19),
      hitLayer('electric-cage', 17),
      hitLayer('implosion', 22),
      hitLayer('shock', 28, { scale: 1.12 }),
    ],
  ),
}

export function actFor(id) {
  if (Object.hasOwn(moves, id)) return structuredClone(moves[id])
  getEffect(id)
  return sequence(id, 'cast', [17], [hand('charge', 2, 12), travel(id, 8, 20), hitLayer(id, 17)])
}
const between = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const integer = (v, min, max) => Number.isInteger(v) && between(v, min, max)
const hex = (c) => typeof c === 'string' && /^#?[a-fA-F0-9]{6}$/.test(c)
export function validate(r) {
  if (!r || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 50)
    throw new Error('请填写名称，最多 50 字')
  if (
    !integer(r.width, 16, 256) ||
    !integer(r.height, 16, 256) ||
    !integer(r.frames, 1, 180) ||
    !integer(r.fps, 1, 60)
  )
    throw new Error('画幅 16–256 像素，帧数 1–180，帧率 1–60')
  if (!Array.isArray(r.layers) || !integer(r.layers.length, 1, 16)) throw new Error('请保留 1–16 层效果')
  if (!['cast', 'sweep', 'dash', 'vault'].includes(r.action)) throw new Error('请指定正确的角色动作')
  if (
    !Array.isArray(r.hits) ||
    r.hits.some(
      (h, i) =>
        !integer(h.at, 0, r.frames - 1) ||
        !integer(h.freeze, 0, 24) ||
        !between(h.shake, 0, 8) ||
        !between(h.push, 0, 32) ||
        (i && h.at <= r.hits[i - 1].at),
    )
  )
    throw new Error('命中帧必须按时间顺序排列')
  r.layers.forEach((l, i) => {
    getEffect(l.id)
    if (
      !integer(l.start, 0, r.frames - 1) ||
      !integer(l.end, l.start + 1, r.frames) ||
      !integer(l.seed, 0, 999999) ||
      !between(l.x, -256, 512) ||
      !between(l.y, -256, 512) ||
      !between(l.toX ?? l.x, -256, 512) ||
      !between(l.toY ?? l.y, -256, 512) ||
      !between(l.scale, 0.1, 5) ||
      !between(l.angle, -360, 360) ||
      !between(l.light, 0, 3) ||
      !between(l.opacity, 0, 1) ||
      !anchors.includes(l.anchor) ||
      !['back', 'front'].includes(l.pass)
    )
      throw new Error('第 ' + (i + 1) + ' 层的时间、位置或颜色设置无效')
    if (
      l.palette !== undefined &&
      !Object.hasOwn(palettes, l.palette) &&
      !(Array.isArray(l.palette) && l.palette.length === 6 && l.palette.every(hex))
    )
      throw new Error('调色板须为预设或六个颜色值')
  })
  return r
}

function renderLayer(target, l, state, tick) {
  if (tick < l.start || tick >= l.end) return
  const { frames } = getEffect(l.id)
  const blend = (tick - l.start) / Math.max(1, l.end - l.start - 1)
  const index = l.repeat ? (tick - l.start) % frames : Math.round(blend * (frames - 1))
  const origin =
    l.anchor === 'stage' ? [0, 0] : l.anchor === 'target' ? state.targetJoints.chest : state.joints[l.anchor]
  const x = origin[0] + l.x + ((l.toX ?? l.x) - l.x) * blend
  const y = origin[1] + l.y + ((l.toY ?? l.y) - l.y) * blend
  emit(target, l.id, l.reverse ? frames - 1 - index : index, { ...l, x, y })
}

export function renderInto(r, tick, target, options = {}) {
  const state = staging(r, tick)
  const render = (pass) => {
    for (const l of r.layers) if (l.pass === pass && !l.mute) renderLayer(target, l, state, state.sample)
  }
  render('back')
  if (options.target ?? r.target) body(target, state.target, true)
  if (options.body ?? r.actor) body(target, state.pose, false)
  render('front')
  return state
}
export function createAct(source) {
  const spec = validate(typeof source === 'string' ? actFor(source) : structuredClone(source))
  let cursor = 0
  const buffer = createFrame(spec.width, spec.height)
  return {
    spec,
    get index() {
      return spec.loop ? Math.floor(cursor) % spec.frames : Math.min(spec.frames - 1, Math.floor(cursor))
    },
    get done() {
      return !spec.loop && cursor >= spec.frames
    },
    get shake() {
      return staging(spec, this.index).shake
    },
    get joints() {
      return staging(spec, this.index).joints
    },
    seek(frame) {
      if (!Number.isFinite(frame)) throw new Error('帧序无效')
      cursor = Math.max(0, frame)
    },
    update(dt) {
      if (!Number.isFinite(dt) || dt < 0) throw new Error('时间以秒计')
      cursor += dt * spec.fps
    },
    draw(target, opts = {}) {
      return renderInto(spec, this.index, target, opts)
    },
    pixels(index = this.index, bg = null) {
      clearFrame(buffer)
      renderInto(spec, index, buffer)
      return composite(buffer, undefined, bg)
    },
  }
}

export function bake(source, columns) {
  const act = createAct(source)
  const r = act.spec
  columns ??= Math.min(7, r.frames)
  if (!integer(columns, 1, r.frames)) throw new Error('序列图列数无效')
  const width = r.width * columns,
    height = r.height * Math.ceil(r.frames / columns)
  const pixels = new Uint8ClampedArray(width * height * 4),
    tiles = []
  for (let i = 0; i < r.frames; i++) {
    const data = act.pixels(i)
    const x = (i % columns) * r.width,
      y = Math.floor(i / columns) * r.height
    tiles.push({ x, y, w: r.width, h: r.height })
    for (let row = 0; row < r.height; row++)
      pixels.set(data.subarray(row * r.width * 4, (row + 1) * r.width * 4), ((y + row) * width + x) * 4)
  }
  return {
    width,
    height,
    pixels,
    meta: {
      id: r.name,
      width,
      height,
      tiles,
      fps: r.fps,
      columns,
      loop: r.loop,
      pivot: [r.width / 2, r.height / 2],
      act: { action: r.action, hits: r.hits, poses: r.hits.map((h) => staging(r, h.at).joints) },
    },
  }
}
