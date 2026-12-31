// A text screenplay and the detailed timeline use the same open JSON format.
// Directives are optional. Plain sentences can be storyboarded without a model.
export const kinds = { rabbit: '白兔', fox: '赤狐', bear: '小熊', bird: '青鸟', mouse: '田鼠', bot: '机器人' }
export const locations = { station: '车站', valley: '雪谷', market: '灯市', house: '温室', stage: '空场' }
export const gestures = {
  idle: '等待',
  walk: '走路',
  run: '奔跑',
  wave: '挥手',
  look: '仰望',
  offer: '递出',
  jump: '跳跃',
  point: '指路',
  kneel: '弯腰',
  water: '浇水',
}
export const props = { none: '空手', parcel: '包裹', letter: '信封', pot: '花盆', lamp: '提灯', can: '水壶' }
export const foley = {
  none: '静音',
  steps: '脚步',
  door: '开门',
  steam: '蒸汽',
  wind: '风声',
  paper: '纸张',
  water: '水滴',
  train: '车轮',
  crowd: '市集',
}
export const weather = { clear: '晴天', snow: '雪', petals: '花瓣', rain: '雨', lights: '萤火' }
export const sets = { station: 'noon', valley: 'winter', market: 'night', house: 'spring', stage: 'noon' }
export const lights = { noon: '晴昼', winter: '雪天', night: '暮夜', spring: '春日' }
export const shapes = {
  cube: '方块',
  sphere: '球体',
  tree: '松树',
  lamp: '路灯',
  box: '木箱',
  flowers: '花丛',
  bench: '长椅',
  flag: '旗帜',
  pot: '花盆',
}
export const cameras = {
  wide: '远景',
  medium: '中景',
  close: '近景',
  low: '低角度',
  side: '侧移',
  high: '俯拍',
}
export const names = ['雪团', '栗子', '时针', '青芽', '阿绒', '阿木']
export const coats = ['#276b8b', '#17675f', '#985337', '#d46344', '#7f578a', '#624e8b']

export function cameraPair(type = 'medium', x = 0) {
  const rigs = {
    wide: [
      [2.4, 3.5, 9.15, 0, 1.43, -0.46, 46],
      [-0.5, 2.2, 7.45, 0, 1.3, -0.26, 44],
    ],
    medium: [
      [-0.64, 1.45, 5.9, 0, 1.02, 0, 44],
      [0.74, 1.32, 5.32, 0, 1.03, 0, 44],
    ],
    close: [
      [x + 0.42, 1.35, 3.92, x, 1.1, 0.0, 39],
      [x - 0.36, 1.15, 3.18, x, 1.14, 0.01, 38],
    ],
    low: [
      [-1.1, 0.49, 5.65, 0, 1.38, -0.1, 46],
      [0.52, 0.88, 5.2, 0, 1.26, -0.12, 46],
    ],
    side: [
      [-2.7, 1.6, 5.36, -0.3, 1.07, -0.1, 49],
      [2.34, 1.8, 5.42, 0.24, 1.12, -0.08, 48],
    ],
    high: [
      [0.42, 5.46, 6.34, 0, 0.78, -0.2, 47],
      [1.5, 3.18, 5.71, 0, 0.94, 0, 45],
    ],
  }
  const [from, to] = rigs[type]
  return { from, to }
}

export function newWorld(id, kind) {
  return {
    id,
    name: locations[kind],
    kind,
    light: sets[kind],
    weather: { station: 'clear', market: 'lights', house: 'petals', stage: 'clear', valley: 'snow' }[kind],
    props: [],
  }
}
export function newActor(id, index = 0) {
  const name = names[index % names.length]
  return { id, name, kind: Object.keys(kinds)[index % 6], coat: coats[index % 6], scale: 1 }
}
export function cue(id, x = 0, action = 'idle', prop = 'none') {
  return { id, from: [x, 0, 0], to: [x, 0, 0], action, prop, face: x > 0 ? -1 : 1 }
}
export function newShot(scene, actors = [], caption = '') {
  return {
    scene,
    seconds: 4,
    caption,
    ...cameraPair('medium'),
    actors,
    transition: 'cut',
    blur: 0,
    sound: 'none',
  }
}

const tuple = (v, n) =>
  Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 100)
const isName = (s) => typeof s === 'string' && s.trim() && s.length <= 30
const shade = (s) => typeof s === 'string' && /^#[0-9A-Fa-f]{6}$/.test(s)
const isin = (list, key) => typeof key === 'string' && Object.hasOwn(list, key)
const scale = (n) => Number.isFinite(n) && n >= 0.1 && n <= 8
const validIDs = (rows) =>
  Array.isArray(rows) &&
  rows.length > 0 &&
  rows.length <= 32 &&
  rows.every((r) => isName(r?.id) && isName(r.name)) &&
  new Set(rows.map((r) => r.id)).size === rows.length

export function validateScript(data) {
  const { cast, scenes, shots } = data
  if (!validIDs(cast) || !validIDs(scenes))
    throw new Error('角色与场景需要名称和不同的编号，分别可设 1–32 个')
  for (const c of cast) {
    if (!isin(kinds, c.kind) || !shade(c.coat) || !scale(c.scale ?? 1))
      throw new Error('角色造型无效 ' + c.name)
  }
  for (const s of scenes) {
    if (!isin(locations, s.kind) || !isin(lights, s.light) || !isin(weather, s.weather))
      throw new Error('场景参数无效 ' + s.name)
    if (
      !Array.isArray(s.props) ||
      s.props.length > 60 ||
      s.props.some(
        (p) =>
          !p ||
          !isin(shapes, p.kind) ||
          !tuple(p.at, 3) ||
          (p.to !== undefined && !tuple(p.to, 3)) ||
          !scale(p.scale ?? 1) ||
          !shade(p.color),
      )
    )
      throw new Error('场景道具无效 ' + s.name)
  }
  for (const [i, s] of shots.entries()) {
    if (
      !s ||
      !scenes.some((scene) => scene.id === s.scene) ||
      !Array.isArray(s.actors) ||
      s.actors.length > 8 ||
      !['cut', 'fade', 'iris'].includes(s.transition) ||
      !isin(foley, s.sound) ||
      !Number.isFinite(s.blur) ||
      s.blur < 0 ||
      s.blur > 12
    )
      throw new Error('请检查第 ' + (i + 1) + ' 镜的场景、转场、声音和景深')
    const actors = new Set()
    for (const actor of s.actors) {
      if (
        !actor ||
        !cast.some((c) => c.id === actor.id) ||
        actors.has(actor.id) ||
        !tuple(actor.from, 3) ||
        !tuple(actor.to, 3) ||
        !isin(gestures, actor.action) ||
        !isin(props, actor.prop) ||
        ![-1, 1].includes(actor.face)
      )
        throw new Error('请检查第 ' + (i + 1) + ' 镜中的角色、路径和道具')
      actors.add(actor.id)
    }
    if (s.speaker && !actors.has(s.speaker)) throw new Error('说话角色须出现在这一镜')
    if (s.train !== undefined && !tuple(s.train, 2)) throw new Error('列车位置须给出起止值')
    if (s.growth !== undefined && (!tuple(s.growth, 2) || s.growth.some((value) => value < 0 || value > 3)))
      throw new Error('开花高度限制在 0–3')
  }
}

const detect = (map, word) => Object.keys(map).find((id) => word === id || map[id] === word)
const pick = (text, options, otherwise) => options.find(([, words]) => words.test(text))?.[0] || otherwise
const scenesInText = [
  ['station', /车站|列车|月台|站台|汽笛/],
  ['valley', /雪谷|雪山|山谷|雪地|暴雪/],
  ['market', /广场|灯市|集市|街道|市场|小镇/],
  ['house', /温室|花园|暖房|植物园/],
]
const verbs = [
  ['run', /跑|赶|追/],
  ['wave', /招手|挥手|告别/],
  ['walk', /走|散步|路过/],
  ['jump', /跳|开心|欢呼/],
  ['offer', /接过|递|送|拿/],
  ['look', /仰望|抬头|天空/],
  ['water', /浇水/],
  ['point', /指向|指引|指路/],
  ['kneel', /弯腰|蹲下|拾/],
]
const items = [
  ['letter', /信封|来信|明信片/],
  ['parcel', /包裹|快递/],
  ['lamp', /灯笼|灯火/],
  ['can', /浇水|水壶/],
  ['pot', /花盆|种子/],
]

export function storyboard(source) {
  const raw = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const cast = [],
    lines = []
  let title = '新故事'
  for (const line of raw) {
    if (line.startsWith('#')) {
      title = line.slice(1).trim()
      continue
    }
    if (line.startsWith('@')) {
      const [name, kind, coat] = line.slice(1).trim().split(/\s+/)
      const actor = newActor('p' + (cast.length + 1), cast.length)
      actor.name = name
      if (kind) actor.kind = detect(kinds, kind)
      if (coat) actor.coat = coat
      cast.push(actor)
    } else if (line.includes('|')) lines.push(line)
    else lines.push(...line.split(/(?<=[。？！!?])/u).filter(Boolean))
  }
  if (!cast.length) cast.push(newActor('p1'), newActor('p2', 1))
  if (new Set(cast.map((a) => a.name)).size !== cast.length)
    throw new Error('请为剧本中的每个角色使用不同的名字')
  const scenes = [],
    shots = []
  let location = 'station'
  for (const [i, line] of lines.entries()) {
    const tokens = line.split('|').map((s) => s.trim())
    const directed = tokens.length > 1
    if (directed && tokens.length !== 6)
      throw new Error('分镜行需填「场景 | 秒数 | 景别 | 演员 | 音效 | 字幕」')
    const [set, seconds, lens, roles, sound] = tokens
    const caption = tokens.at(-1)
    location = directed ? detect(locations, set) : pick(caption, scenesInText, location)
    if (!location) throw new Error('未识别的场景 ' + set)
    if (!scenes.some((s) => s.id === location)) scenes.push(newWorld(location, location))
    const named = cast.filter((c) => caption.includes(c.name))
    const parts = directed
      ? roles
          .split(/[,，]/)
          .filter(Boolean)
          .map((row) => {
            const [name, move = '等待', prop = '空手'] = row.trim().split(/\s+/)
            const person = cast.find((c) => c.name === name)
            if (!person) throw new Error('未定义角色 ' + name)
            const action = detect(gestures, move),
              item = detect(props, prop)
            if (!action || !item) throw new Error('动作或道具无效 ' + row)
            return { id: person.id, action, prop: item }
          })
      : (named.length ? named : [cast[0]]).map((person) => ({
          id: person.id,
          action: pick(caption, verbs, 'idle'),
          prop: pick(caption, items, 'none'),
        }))
    const actors = parts.map(({ id, action, prop }, j) => {
      const x = (j - (parts.length - 1) / 2) * 1.14
      const a = cue(id, x, action, prop)
      if (action === 'walk' || action === 'run') {
        a.from[0] -= Math.sign(a.face) * (parts.length === 1 ? 1.23 : 0.48)
        a.to[0] += a.face * (parts.length === 1 ? 0.42 : 0.07)
      }
      return a
    })
    const shot = newShot(location, actors, caption)
    const preset = directed
      ? detect(cameras, lens)
      : i === 0
        ? 'wide'
        : actors.length === 1 && i % 3 === 1
          ? 'close'
          : i % 2
            ? 'side'
            : 'medium'
    if (!preset) throw new Error('无效景别 ' + lens)
    const rig = parts.length > 2 && preset === 'medium' ? 'wide' : preset
    Object.assign(shot, cameraPair(rig, actors[0]?.to[0] || 0))
    shot.seconds = directed ? Number(seconds) : Math.max(2.5, Math.round(caption.length * 0.32 * 2) / 2)
    shot.sound = directed
      ? detect(foley, sound)
      : actors.some((a) => ['run', 'walk'].includes(a.action))
        ? 'steps'
        : 'none'
    shot.blur = rig === 'close' ? 3 : 0
    shot.transition = shots.length && shots.at(-1).scene !== location ? 'fade' : 'cut'
    if (actors.length && /[“”"]/.test(caption)) shot.speaker = actors[0].id
    shots.push(shot)
  }
  return { title, fps: 24, cast, scenes, shots }
}
