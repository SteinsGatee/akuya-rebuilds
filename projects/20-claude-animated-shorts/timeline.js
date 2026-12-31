import { validateScript } from './script.js'
export const palettes = {
  dusk: {
    name: '暮蓝',
    sky: '#111733',
    horizon: '#e5a19a',
    sea: '#174362',
    foam: '#72cfce',
    cloud: '#c3b7dc',
    fog: '#718bb4',
    land: '#436963',
    light: '#ffe1a8',
  },
  morning: {
    name: '晨雾',
    sky: '#315683',
    horizon: '#ffdcb4',
    sea: '#226c88',
    foam: '#bff5e4',
    cloud: '#fff4db',
    fog: '#e8bdaf',
    land: '#5b876b',
    light: '#ffebc6',
  },
  polar: {
    name: '极夜',
    sky: '#07193a',
    horizon: '#459b98',
    sea: '#102d52',
    foam: '#85e8d9',
    cloud: '#a7d4e6',
    fog: '#37858b',
    land: '#468888',
    light: '#cdfdff',
  },
}
export const actions = {
  wait: '守候',
  offer: '捧起星星',
  lift: '放飞',
  watch: '仰望',
  wave: '招手',
  rejoice: '庆祝',
}
const validTuple = (tuple, n) => Array.isArray(tuple) && tuple.length === n && tuple.every(Number.isFinite)
export function checkStory(story) {
  if (!story || typeof story.title !== 'string' || !story.title.trim() || story.title.length > 60)
    throw new Error('片名须为 1–60 个字')
  const { fps, palette, coat, shots } = story
  if (!Number.isInteger(fps) || fps < 8 || fps > 60) throw new Error('帧率须为 8–60 的整数')
  if (!story.cast && (!Object.hasOwn(palettes, palette) || !/^#[\da-f]{6}$/i.test(coat)))
    throw new Error('请检查色调和外套颜色')
  if (!Array.isArray(shots) || !shots.length || shots.length > 60) throw new Error('需要 1–60 个镜头')
  if (story.cast) validateScript(story)
  shots.forEach((s, i) => {
    if (
      !s ||
      !Number.isFinite(s.seconds) ||
      s.seconds < 1 / fps ||
      s.seconds > 60 ||
      typeof s.caption !== 'string' ||
      s.caption.length > 36 ||
      (!story.cast && !Object.hasOwn(actions, s.action))
    )
      throw new Error('镜头 ' + (i + 1) + ' 的时长、字幕或动作无效')
    for (const c of [s.from, s.to]) {
      if (!validTuple(c, 7) || c[6] < 12 || c[6] > 100 || c.some((x) => Math.abs(x) > 100))
        throw new Error('镜头 ' + (i + 1) + ' 需要七个相机参数，视角为 12–100 度')
    }
    if (story.cast) return
    for (const path of [s.star, s.boat]) {
      if (!validTuple(path, 2) || path.some((x) => x < 0 || x > 1))
        throw new Error('星星和小船的进度须在 0–1 之间')
    }
  })
  return story
}
export const mix = (a, b, p) => a + (b - a) * p
export const smooth = (t) => t * t * (3 - 2 * t)
export const clamp = (t) => Math.max(0, Math.min(1, t))
export function timeline(story) {
  checkStory(story)
  let frames = 0
  const shots = story.shots.map((s, index) => {
    const start = frames
    frames += Math.round(story.fps * s.seconds)
    return { ...s, index, start, end: frames }
  })
  return { shots, frames }
}
export function sample(story, frame) {
  const { shots, frames } = timeline(story)
  frame = Math.max(0, Math.min(frames - 1, Math.floor(frame)))
  const shot = shots.find((s) => s.end > frame)
  const p = (frame - shot.start) / Math.max(1, shot.end - shot.start - 1)
  const camera = shot.from.map((v, i) => mix(v, shot.to[i], smooth(p)))
  const track = ([a, b] = [0, 0]) => mix(a, b, p)
  const fade = clamp(Math.min(frame - shot.start + 1, shot.end - frame) / (story.fps * 0.16))
  return { shot, p, camera, star: track(shot.star), boat: track(shot.boat), time: frame / story.fps, fade }
}
