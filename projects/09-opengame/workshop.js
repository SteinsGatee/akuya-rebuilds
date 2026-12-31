// Portable content. Each custom stage is validated before a browser or agent may build it.
export const boards = {
  maze: [
    '#########',
    '#S.*..#.#',
    '#.###.#.#',
    '#...#.*.#',
    '###.#.#.#',
    '#...#.#.#',
    '#.###.#.#',
    '#....*#E#',
    '#########',
  ],
  warehouse: ['#######', '#.....#', '#..T..#', '#.....#', '#..B..#', '#..P..#', '#######'],
  picture: ['01010', '11111', '11111', '01110', '00100'],
}

export const story = [
  {
    line: '天快黑了，海边出现两盏灯。',
    choices: [
      ['去海港', 1],
      ['去山顶', 2],
    ],
  },
  {
    line: '码头空着，只有一张旧海图。',
    choices: [
      ['跟着星标走', 3],
      ['独自下水', 'lost'],
    ],
  },
  {
    line: '一只夜鸟衔来半封信。',
    choices: [
      ['向它问路', 3],
      ['往雾里走', 'lost'],
    ],
  },
  {
    line: '潮水退去，旧桥下传来敲击声。',
    choices: [
      ['解开绳结', 'won'],
      ['等待涨潮', 'lost'],
    ],
  },
]

const neighbors = (x, width) => [x - width, x + width, x - 1, x + 1]
const assert = (ok, message) => {
  if (!ok) throw new Error(message)
}

export function validateBoard(mode, rows) {
  const n = boards[mode]?.length
  assert(
    n &&
      Array.isArray(rows) &&
      rows.length === n &&
      rows.every((row) => typeof row === 'string' && row.length === n),
    '地图尺寸不匹配',
  )
  const map = rows.join('')
  const positions = (c) => [...map].flatMap((cell, i) => (cell === c ? [i] : []))
  if (mode === 'picture') {
    assert(/^[01]+$/.test(map) && map.includes('1'), '像素谜题至少需要一个亮格')
    return
  }
  assert(
    rows.every((row, y) =>
      y === 0 || y === n - 1 ? /^#+$/.test(row) : row[0] === '#' && row[n - 1] === '#',
    ),
    '保留地图外墙',
  )
  if (mode === 'maze') {
    assert(
      /^[.#SE*]+$/.test(map) &&
        map[10] === 'S' &&
        map[70] === 'E' &&
        positions('S').length === 1 &&
        positions('E').length === 1,
      '保留迷宫起点与终点',
    )
    assert(positions('*').length === 3, '请放置三颗星')
    const seen = new Set([10])
    for (const k of seen) for (const j of neighbors(k, n)) if (map[j] !== '#') seen.add(j)
    assert(
      [70, ...positions('*')].every((k) => seen.has(k)),
      '有星星或出口走不到',
    )
    return
  }
  assert(
    /^[.#TPB]+$/.test(map) && ['T', 'P', 'B'].every((c) => positions(c).length === 1),
    '需要一名角色、一个箱子和一个目标',
  )
  // Search (actor, box), not just open cells. A box in a corner may be reachable but impossible to push.
  const size = n * n
  const seen = new Set([map.indexOf('P') * size + map.indexOf('B')])
  for (const state of seen) {
    const player = Math.floor(state / size),
      box = state % size
    if (map[box] === 'T') return
    for (const target of neighbors(player, n)) {
      if (map[target] === '#') continue
      const next = target === box ? box + target - player : box
      if (map[next] !== '#') seen.add(target * size + next)
    }
  }
  throw new Error('箱子无法推到目标，请调整地图')
}

function checkDialogue(nodes) {
  assert(Array.isArray(nodes) && nodes.length >= 1 && nodes.length <= 20, '剧情需 1–20 个场景')
  const wins = []
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]
    assert(
      typeof node?.line === 'string' && node.line.length > 0 && node.line.length <= 32,
      '每句对白限 1–32 字',
    )
    assert(Array.isArray(node.choices) && node.choices.length === 2, '每一幕应有两个选项')
    for (const entry of node.choices) {
      assert(Array.isArray(entry) && entry.length === 2, '选项需要文字和去向')
      const [label, next] = entry
      assert(typeof label === 'string' && label && label.length <= 12, '选项为 1–12 字')
      assert(
        next === 'won' || next === 'lost' || (Number.isInteger(next) && next > i && next < nodes.length),
        '只能跳到后续场景或结局',
      )
    }
    wins[i] = node.choices.some(([, next]) => next === 'won' || wins[next])
  }
  assert(wins[0], '剧情没有通往成功的路线')
}

export const extraFields = [
  'course',
  'board',
  'sprite',
  'rules',
  'dialogue',
  'cta',
  'accent',
  'image',
  'orientation',
]
export function validateContent(spec) {
  if (spec.board !== undefined) validateBoard(spec.mode, spec.board)
  if (spec.dialogue !== undefined) {
    assert(spec.mode === 'story', '剧情仅用于分支故事')
    checkDialogue(spec.dialogue)
  }
  if (spec.sprite !== undefined)
    assert(
      Array.isArray(spec.sprite) &&
        spec.sprite.length === 12 &&
        spec.sprite.every((row) => typeof row === 'string' && /^[0-5]{12}$/.test(row)),
      '图标须是 12 行、每行 12 个 0–5 数字',
    )
  if (spec.image !== undefined)
    assert(
      typeof spec.image === 'string' &&
        spec.image.length <= 360000 &&
        /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(spec.image),
      '请导入不超过 260 KB 的 PNG',
    )
  if (spec.accent !== undefined)
    assert(typeof spec.accent === 'string' && /^#[a-f0-9]{6}$/i.test(spec.accent), '请指定六位主色值')
  if (spec.orientation !== undefined)
    assert(['portrait', 'landscape'].includes(spec.orientation), '画面方向无效')
  if (spec.rules !== undefined) {
    assert(Array.isArray(spec.rules) && spec.rules.length <= 12, '最多启用 12 条规则')
    for (const r of spec.rules) {
      assert(
        r && ['score', 'time', 'miss'].includes(r.on) && Number.isInteger(r.at) && r.at > 0 && r.at <= 180,
        '触发条件无效',
      )
      assert(['time', 'life', 'message'].includes(r.give), '奖励类型无效')
      if (r.give === 'message')
        assert(typeof r.value === 'string' && r.value.trim() && r.value.length <= 16, '提示文字须为 1–16 字')
      else
        assert(
          Number.isInteger(r.value) && r.value >= 1 && r.value <= (r.give === 'life' ? 3 : 30),
          '奖励数值超出范围',
        )
    }
  }
  if (spec.cta !== undefined) {
    assert(
      typeof spec.cta?.label === 'string' && spec.cta.label.trim() && spec.cta.label.length <= 14,
      '行动按钮限 1–14 字',
    )
    assert(
      typeof spec.cta?.url === 'string' &&
        spec.cta.url.length <= 1024 &&
        new URL(spec.cta.url).protocol === 'https:',
      '目标链接必须使用 HTTPS',
    )
  }
}

const between = (v, a, b) => typeof v === 'number' && Number.isFinite(v) && v >= a && v <= b
const ints = (list, a, b) => list.every((n) => Number.isInteger(n) && between(n, a, b))
function courseOK(id, values) {
  if (id === 'pipes')
    return (
      typeof values === 'string' &&
      values.length === 8 &&
      /^[DR]+$/.test(values) &&
      values.split('D').length === 5
    )
  if (!Array.isArray(values) || values.length < 1 || values.length > 40) return false
  switch (id) {
    case 'catch':
      return values.every((v) => between(Math.abs(v), 40, 380)) && values.some((v) => v > 0)
    case 'jump':
      return values.every((v) => between(v, 0.9, 2.3))
    case 'orbit':
      return values.every((v) => between(v, 0.88, 5.3))
    case 'tap':
      return ints(values, 0, 8)
    case 'garden':
      return new Set(values).size === values.length && ints(values, 0, 15)
    case 'pairs':
      return (
        values.length === 16 &&
        ints(values, 0, 7) &&
        values.every((n) => values.filter((v) => v === n).length === 2)
      )
    case 'stack':
      return (
        values.length === 4 &&
        between(values[0], 36, 210) &&
        between(values[1], 0.9, 3) &&
        between(values[2], 0, 0.2) &&
        Number.isInteger(values[3]) &&
        between(values[3], 1, 20)
      )
    case 'channel':
    case 'tower':
      return ints(values, 0, 2)
    case 'glider':
      return ints(values, 215, 382)
    case 'aim':
      return ints(values, 61, 359)
    case 'rebound':
      return (
        values.length === 4 &&
        between(values[0], 28, 392) &&
        between(values[1], 116, 380) &&
        between(values[2], -185, 185) &&
        between(values[3], 160, 330)
      )
    case 'balance':
      return (
        values.length === 3 &&
        between(values[0], -125, 125) &&
        between(values[1], 0, 54) &&
        between(values[2], 1, 4)
      )
    case 'echo':
      return values.length >= 2 && values.length <= 12 && ints(values, 0, 3)
    case 'hanoi':
      return (
        values.length === 3 &&
        values.every((list) => Array.isArray(list) && list.every((v, i) => i === 0 || v < list[i - 1])) &&
        values.flat().length <= 4 &&
        values.flat().slice().sort().join('') === '1234'.slice(0, values.flat().length)
      )
    case 'route':
      return (
        [3, 4].includes(values.length) &&
        values[0]?.[0] === 'S' &&
        values.every((r) => typeof r === 'string' && r.length === values.length && /^[S.#]+$/.test(r))
      )
    case 'fuse':
      return values.length === 16 && ints(values, 0, 3)
    case 'slide': {
      if (!ints(values, 0, 8)) return false
      return values.every((n, i) => {
        const a = i ? values[i - 1] : 8
        return Math.abs((a % 3) - (n % 3)) + Math.abs(Math.floor(a / 3) - Math.floor(n / 3)) === 1
      })
    }
    case 'math':
      return values.length === 3 && ints(values, 0, 99) && values[0] <= 2 && values[1] >= 1 && values[2] >= 1
    case 'voyage':
      return values.length <= 12 && ints(values, 0, 1)
    default:
      return false
  }
}

export function levelGoal(spec, defaultGoal) {
  const values = spec.course
  if (values === undefined) return defaultGoal
  assert(courseOK(spec.mode, values), '关卡数据与玩法不匹配')
  switch (spec.mode) {
    case 'echo':
      return values.length - 1
    case 'hanoi':
      return values.flat().length
    case 'route':
      return [...values.join('')].filter((c) => c !== '#').length
    case 'voyage':
      return values.length
    default:
      return defaultGoal
  }
}
