import { extraFields, validateContent, levelGoal } from './workshop.js'
export const modes = {
  catch: {
    name: '接住星星',
    title: '潮汐收信人',
    theme: 'tide',
    goal: 7,
    hint: '左右拖动小船，接住星星，躲开暗礁。',
    keys: '拖动或按 ← → 移动',
    icon: 'boat',
  },
  jump: {
    name: '跳跃跑酷',
    title: '月球快递',
    theme: 'dawn',
    goal: 8,
    hint: '看准箱子靠近的时机，轻点起跳。',
    keys: '轻点画面或按空格跳跃',
    icon: 'runner',
  },
  orbit: {
    name: '轨道对准',
    title: '行星校准师',
    theme: 'violet',
    goal: 6,
    hint: '白色卫星进入金色圆弧时，按下信号键。',
    keys: '轻点画面或按空格发信号',
    icon: 'orbit',
  },
  tap: {
    name: '反应点击',
    title: '寻星电台',
    theme: 'mint',
    goal: 9,
    hint: '星星短暂出现，趁窗口熄灭前点亮它。',
    keys: '触摸星星或按数字 1–9',
    icon: 'tap',
  },
  garden: {
    name: '翻转花园',
    title: '晚风花园',
    theme: 'mint',
    goal: 16,
    hint: '点击会翻转自己和上下左右的花。让每朵花都盛开。',
    keys: '点格子，或方向键选择、空格翻转',
    icon: 'flower',
  },
  pairs: {
    name: '翻牌配对',
    title: '灯会回忆录',
    theme: 'dawn',
    goal: 8,
    hint: '一次翻两张，找齐八对相同的图案。',
    keys: '点卡片，或方向键选择、空格翻面',
    icon: 'cards',
  },
  maze: {
    name: '迷宫寻路',
    title: '千岛航线',
    theme: 'tide',
    goal: 4,
    hint: '收齐三颗星，再到右下角的金色出口。',
    keys: '按方向键或点屏幕下方的方向按钮',
    icon: 'maze',
  },
  pipes: {
    name: '旋转管线',
    title: '接通星港',
    theme: 'violet',
    goal: 10,
    hint: '顺时针旋转管线，把左上入口的光送到右下出口。',
    keys: '点管线，或方向键选择、空格旋转',
    icon: 'pipes',
  },
}

const solo = '轻点画面或按空格'
const arrows = '点选位置或按方向键'
const cells = '触摸或方向键选择，空格确认'
const more = [
  [
    'stack',
    '叠高楼',
    '海边旅店',
    'dawn',
    7,
    '把移动中的楼层稳稳叠上去。重叠太少会丢失机会。',
    solo,
    'blocks',
    1.95,
  ],
  [
    'channel',
    '立体飞行',
    '云顶快线',
    'violet',
    7,
    '点方向格或按方向键，穿过金环。',
    arrows,
    'plane',
    1.75,
  ],
  [
    'glider',
    '气球滑翔',
    '薄荷信风',
    'mint',
    6,
    '点一下给气球升力，飞过彩色浮标间的缝隙。',
    solo,
    'balloon',
    1.95,
  ],
  ['aim', '灯塔射线', '北岸守夜', 'tide', 6, '瞄准移动的发光核心发射信号。', solo, 'target', 2.25],
  [
    'rebound',
    '弹球回收',
    '冰川弹球',
    'tide',
    5,
    '移动挡板接住每次下落的光球。',
    '拖动挡板或按左右键',
    'bat',
    3.15,
  ],
  [
    'balance',
    '重力平衡',
    '玻璃山脊',
    'mint',
    9,
    '左右调节平台，让金球留在白线之间。每稳住一秒得一分。',
    arrows,
    'scale',
    1.3,
  ],
  [
    'tower',
    '三线守护',
    '守灯人',
    'dawn',
    8,
    '把流动的炮塔对准进攻的飞石，自动拦截。',
    '点一条轨道或按上下键',
    'castle',
    1.95,
  ],
  [
    'echo',
    '记忆信号',
    '星空回声',
    'violet',
    4,
    '看清闪亮的色块，按刚才的顺序重放。',
    '轻点色块或按 1–4',
    'signal',
  ],
  [
    'hanoi',
    '搬运圆盘',
    '三座灯塔',
    'dawn',
    3,
    '把三片圆盘移到最右边，大盘不能放在小盘上。',
    '依次点两根柱或按 1–3',
    'hanoi',
  ],
  [
    'picture',
    '像素填图',
    '花房手稿',
    'mint',
    5,
    '行列数字表示连续亮格数量，多组之间至少空一格。',
    cells,
    'picture',
  ],
  [
    'warehouse',
    '推箱入库',
    '珊瑚仓库',
    'tide',
    1,
    '将木箱推到星形地标。推不动时可重玩。',
    '点方向按钮或按方向键',
    'box',
  ],
  [
    'route',
    '一笔连线',
    '星座引路',
    'violet',
    9,
    '从发光的起点依次连接相邻星点，每个只经过一次。',
    arrows,
    'path',
  ],
  ['fuse', '宝石消除', '浅滩采珠', 'tide', 16, '移除成组相邻的同色珍珠。别让单颗珍珠落单。', cells, 'jewel'],
  [
    'slide',
    '滑块拼图',
    '数字邮局',
    'dawn',
    8,
    '点击空位四周的滑块，让数字按 1–8 排好。',
    '点滑块或按方向键移动空位',
    'tile',
  ],
  ['math', '速算竞赛', '星际算盘', 'mint', 6, '在三张卡片中找到算式的答案。', '点选答案或按 1–3', 'math'],
  [
    'story',
    '分支故事',
    '海图来信',
    'violet',
    3,
    '选一条路，找到夜航人的秘密。',
    '点选故事分支或按 1–2',
    'book',
  ],
  [
    'voyage',
    '物资远征',
    '沙漠邮路',
    'dawn',
    5,
    '抵达五处驿站。风暴天需双倍水，补给不消耗行程。',
    '按 1 前进、2 补水、3 扎营',
    'cactus',
  ],
]
for (const [id, name, title, theme, goal, hint, keys, icon, rate] of more)
  modes[id] = { name, title, theme, goal, hint, keys, icon, rate }

export const themes = {
  tide: {
    name: '海湾',
    sky: '#1c2457',
    sky2: '#4f69aa',
    sun: '#a7faff',
    sea: '#143c64',
    accent: '#66efe3',
    ink: '#101d38',
  },
  dawn: {
    name: '日落',
    sky: '#502e58',
    sky2: '#f28b65',
    sun: '#ffef9a',
    sea: '#71425d',
    accent: '#ffbc80',
    ink: '#311d38',
  },
  violet: {
    name: '星云',
    sky: '#241747',
    sky2: '#865eae',
    sun: '#ffafd8',
    sea: '#442a74',
    accent: '#dfafff',
    ink: '#241738',
  },
  mint: {
    name: '森林',
    sky: '#103d4b',
    sky2: '#3f9f93',
    sun: '#e1ffac',
    sea: '#16545b',
    accent: '#b5f594',
    ink: '#0e2c37',
  },
}
export const arcade = (mode) => ['catch', 'jump', 'orbit', 'tap'].includes(mode) || Boolean(modes[mode]?.rate)
export const limits = { goal: [1, 20], lives: [1, 6], seconds: [15, 180], speed: [60, 150], seed: [1, 99999] }

export const airfields = { dawn: '晨曦风车港', alpine: '雪岭松林', night: '流光夜航', jungle: '碧海浮岛' }
export function defaultFlight() {
  return {
    scene: 'dawn',
    paint: '#dc3e35',
    altitudes: [0, 0, 0, 1, 0, 1, 1],
    camera: 'follow',
    fov: 61,
    radius: 1.48,
  }
}

export function preset(mode = 'catch') {
  if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) throw new Error('没有这个玩法')
  const { title, theme, goal } = modes[mode]
  return {
    mode,
    title,
    theme,
    goal,
    ...(mode === 'channel' ? { flight: defaultFlight() } : {}),
    lives: 3,
    seconds: arcade(mode) ? 50 : 100,
    speed: 100,
    seed: 37,
  }
}

export function validate(spec) {
  if (!spec || Array.isArray(spec) || typeof spec !== 'object') throw new Error('作品需要一份 JSON 对象')
  const base = preset(spec.mode)
  for (const field of Object.keys(spec))
    if (!Object.hasOwn(base, field) && !extraFields.includes(field))
      throw new Error('未定义的作品字段 ' + field)
  if (typeof spec.title !== 'string' || !spec.title.trim() || [...spec.title].length > 14)
    throw new Error('标题应为 1–14 个字')
  if (
    typeof spec.theme !== 'string' ||
    !Object.hasOwn(themes, spec.theme) ||
    !Object.hasOwn(modes, spec.mode)
  )
    throw new Error('请检查配色和玩法')
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (!Number.isInteger(spec[key]) || spec[key] < min || spec[key] > max)
      throw new Error(key + ' 应是 ' + min + '–' + max + ' 的整数')
  }
  const goal = levelGoal(spec, modes[spec.mode].goal)
  if (!arcade(spec.mode) && spec.goal !== goal) throw new Error('益智玩法有固定目标')
  if (arcade(spec.mode)) {
    const rate = modes[spec.mode].rate || { catch: 1.37, jump: 1.52, tap: 0.4, orbit: 1.8 }[spec.mode]
    if (((spec.goal * rate + 1.8) * 100) / spec.speed > spec.seconds)
      throw new Error('设定的时间太短，延长时限或减少目标')
  }
  if (spec.mode === 'channel') {
    const f = spec.flight
    if (
      !f ||
      !Object.hasOwn(airfields, f.scene) ||
      !/^#[a-f0-9]{6}$/i.test(f.paint) ||
      !['near', 'follow', 'wide'].includes(f.camera) ||
      !Number.isFinite(f.fov) ||
      f.fov < 52 ||
      f.fov > 76 ||
      !Number.isFinite(f.radius) ||
      f.radius < 1.25 ||
      f.radius > 2.1 ||
      !Array.isArray(f.altitudes) ||
      f.altitudes.length < 1 ||
      f.altitudes.length > 40 ||
      !f.altitudes.every((n) => n === 0 || n === 1)
    )
      throw new Error('请检查飞行场景、相机、门环和高度数据')
  }
  validateContent(spec)
  return { ...spec, title: spec.title.trim() }
}

export function remix(current, patch) {
  if (!patch || Array.isArray(patch) || typeof patch !== 'object') throw new Error('请提供要修改的字段')
  const next = patch.mode && patch.mode !== current.mode ? preset(patch.mode) : current
  return validate({ ...next, ...patch })
}

const rules = [
  ['stack', /高楼|堆叠|stack/i],
  ['channel', /航道|飞行|channel/i],
  ['glider', /气球|滑翔|glider/i],
  ['aim', /射线|瞄准|aim/i],
  ['rebound', /弹球|挡板|rebound/i],
  ['balance', /重力|平衡|balance/i],
  ['tower', /三线|守护|炮塔|tower/i],
  ['echo', /信号记忆|记忆信号|回声|echo/i],
  ['hanoi', /圆盘|汉诺|hanoi/i],
  ['picture', /填图|数织|picture/i],
  ['warehouse', /推箱|入库|warehouse/i],
  ['route', /连线|一笔|route/i],
  ['fuse', /消除|采珠|fuse/i],
  ['slide', /滑块|拼图|slide/i],
  ['math', /速算|算术|math/i],
  ['story', /故事|分支|story/i],
  ['voyage', /远征|沙漠|voyage/i],
  ['catch', /接星|接住|接落|小船|catch/i],
  ['jump', /跳跃|跳箱|跑酷|jump|runner/i],
  ['orbit', /轨道|校准|节奏|orbit/i],
  ['tap', /反应|打地鼠|点击星|tap/i],
  ['garden', /花园|翻转|开花|garden/i],
  ['pairs', /配对|翻牌|记忆|pairs|memory/i],
  ['maze', /迷宫|寻路|maze/i],
  ['pipes', /管线|水管|接通|pipes/i],
]
const colors = [
  ['tide', /海湾|海洋|蓝色|tide/i],
  ['dawn', /日落|橙色|暖色|dawn/i],
  ['violet', /星云|紫色|violet/i],
  ['mint', /森林|绿色|薄荷|mint/i],
]
export function constraints(text, current = preset()) {
  const update = {}
  const title = text.match(/[《「“"]([^》」”"]+)[》」”"]/)?.[1]
  const rest = text.replace(/[《「“"][^》」”"]+[》」”"]/g, '')
  const mode = rules.find(([, re]) => re.test(rest))?.[0]
  const theme = colors.find(([, re]) => re.test(rest))?.[0]
  if (title) update.title = title
  if (mode) update.mode = mode
  if (theme) update.theme = theme
  const base = mode && current.mode !== mode ? preset(mode) : current
  const hard = /困难|挑战|难一点|hard/i.test(rest)
  const easy = /简单|新手|容易|轻松|easy/i.test(rest)
  if (hard || easy) {
    update.seconds = hard ? (arcade(base.mode) ? 33 : 65) : arcade(base.mode) ? 75 : 150
    if (arcade(base.mode)) {
      update.speed = hard ? 125 : 80
      update.lives = hard ? 2 : 5
    }
  }
  if (arcade(base.mode)) {
    if (/快一点|加速|faster/i.test(rest)) update.speed = Math.min(150, base.speed + 15)
    if (/慢一点|减速|slower/i.test(rest)) update.speed = Math.max(60, base.speed - 15)
  }
  const patterns = {
    lives: /(\d+)\s*(?:条命|次机会|颗心|lives?)/i,
    seconds: /(\d+)\s*(?:秒|s\b|seconds?)/i,
    goal: /(?:目标|收集|接住|获得|达到|goal)\s*(\d+)|(\d+)\s*(?:颗星|分)/i,
    speed: /(?:速度|speed)\s*(\d+)/i,
    seed: /(?:种子|seed)\s*(\d+)/i,
  }
  for (const [key, re] of Object.entries(patterns)) {
    const match = rest.match(re)
    if (match) update[key] = Number(match[1] || match[2])
  }
  if (!arcade(base.mode) && ['lives', 'speed', 'goal'].some((k) => Object.hasOwn(update, k)))
    throw new Error('益智玩法请改时限、种子、标题或配色。')
  return update
}

export function brief(text, current = preset()) {
  const update = constraints(text, current)
  if (!Object.keys(update).length) throw new Error('规则助手没读懂。试试“日落跑酷，5 条命，目标 10 分”。')
  return remix(current, update)
}
