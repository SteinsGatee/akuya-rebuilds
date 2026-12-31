import { boards } from './workshop.js'
export const replay = {
  catch: [
    [1.9, 102, 401],
    [4.1, 130, 411],
    [5.2, 248, 441],
  ],
  jump: [
    [1.24, 'Space'],
    [2.65, 'Space'],
    [4.04, 'Space'],
  ],
  orbit: [
    [0.69, 'Space'],
    [1.49, 'Space'],
    [2.7, 'Space'],
  ],
  tap: [
    [0.42, '5'],
    [1, '8'],
    [1.68, '5'],
  ],
  stack: [
    [0.95, 'Space'],
    [1.87, 'Space'],
    [2.77, 'Space'],
  ],
  glider: Array.from({ length: 8 }, (_, i) => [0.05 + i * 0.85, 'Space']),
  channel: [
    [1.59, 'ArrowRight'],
    [3.12, 'ArrowLeft'],
  ],
  tower: [
    [0.92, 'ArrowDown'],
    [1.92, 'ArrowUp'],
  ],
  slide: [5, 4, 7, 6, 3, 4, 7, 8].map((n, i) => [
    0.38 + i * 0.59,
    96 + (n % 3) * 113,
    186 + Math.floor(n / 3) * 113,
  ]),
  fuse: [0, 2, 4, 6, 8, 10, 12, 14].map((n, i) => [
    0.38 + i * 0.59,
    82 + (n % 4) * 85,
    172 + Math.floor(n / 4) * 85,
  ]),
  warehouse: [
    [0.8, 'ArrowUp'],
    [1.75, 'ArrowUp'],
  ],
  maze: [
    [0.45, 'ArrowDown'],
    [0.92, 'ArrowDown'],
    [1.35, 'ArrowRight'],
    [1.82, 'ArrowRight'],
    [2.45, 'ArrowDown'],
  ],
  hanoi: [
    [0.5, '1'],
    [0.96, '3'],
    [1.65, '1'],
    [2.08, '2'],
    [2.7, '3'],
    [3.02, '2'],
  ],
  story: [
    [0.9, '1'],
    [2.35, '1'],
    [4.6, '1'],
  ],
  balance: [[0.02, 'ArrowLeft']],
  route: [
    [0.42, 'ArrowRight'],
    [0.83, 'ArrowRight'],
    [1.28, 'ArrowDown'],
    [1.76, 'ArrowLeft'],
  ],

  aim: [
    [0.02, 'Space'],
    [1.82, 'Space'],
    [3.24, 'Space'],
  ],
  voyage: [
    [1, '1'],
    [1.86, '3'],
    [2.65, '1'],
    [3.52, '1'],
  ],
}

export function validateReplay(events) {
  const keys = [
    'Hint',
    'ArrowUp',
    'ArrowRight',
    'ArrowDown',
    'ArrowLeft',
    'Space',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
  ]
  if (
    !Array.isArray(events) ||
    events.some((event, i) => {
      if (
        !Array.isArray(event) ||
        !Number.isFinite(event[0]) ||
        event[0] < 0 ||
        (i && events[i - 1][0] > event[0])
      )
        return true
      if (event.length === 2) return !keys.includes(event[1])
      return (
        event.length !== 3 ||
        event.slice(1).some((x, j) => !Number.isFinite(x) || x < 0 || x >= [420, 640][j])
      )
    })
  )
    throw new Error('回放动作需按时间排列，使用游戏按键或画面内坐标')
}

// Baselines are control sequences, not injected scores. They intentionally retain
// the same timing when comparing changes to speed and other game rules.
export function reference(spec) {
  const { mode, goal, course } = spec
  const events = []
  let seed = spec.seed
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const pick = (n) => Math.floor(rand() * n)
  const shuffle = (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = pick(i + 1)
      ;[list[i], list[j]] = [list[j], list[i]]
    }
    return list
  }
  const row = Array.from({ length: goal }, (_, i) => i)
  const digits = (sequence) => [...sequence].map((v, i) => [0.22 + i * 0.48, v])
  const arrows = (sequence) =>
    [...sequence].map((v, i) => [
      0.15 + i * 0.21,
      { L: 'ArrowLeft', R: 'ArrowRight', U: 'ArrowUp', D: 'ArrowDown' }[v],
    ])
  if (mode === 'catch')
    for (let i = 0; i < goal * 2; i++) {
      const next = course?.[i % course.length]
      const x = next
        ? next > 0
          ? next
          : next < -210
            ? 95
            : 325
        : i === 0
          ? 210
          : i === 1 || i % 5 === 2
            ? 106
            : 58 + rand() * 304
      events.push([1.16 + 1.07 * i, x, 425])
    }
  if (mode === 'jump') {
    let t = 1.27
    for (const i of row) {
      events.push([t, 'Space'])
      t += course ? course[i % course.length] : 1.3 + rand() * 0.19
    }
  }
  if (mode === 'orbit') {
    let t = 0.69
    for (const i of row) {
      events.push([t, 'Space'])
      t += (course ? course[i % course.length] : 1.3 + 2.7 * rand()) / 2.48
    }
  }
  if (mode === 'tap') {
    let id = course?.[0] ?? 4
    for (const i of row) {
      events.push([0.45 + 0.52 * i, String(id + 1)])
      id = course ? course[(i + 1) % course.length] : (id + 1 + pick(8)) % 9
    }
  }
  if (mode === 'stack') {
    let t = 0
    for (const i of row) {
      t += Math.PI / 2 / ((course?.[1] ?? 1.65) + i * (course?.[2] ?? 0.055))
      events.push([t, 'Space'])
    }
  }
  if (mode === 'channel' || mode === 'tower') {
    let lane = course?.[0] ?? 1
    for (const i of row) {
      if (mode === 'channel')
        events.push([
          ((0.44 + 1.48 * i) * 100) / spec.speed,
          70 + 140 * lane,
          spec.flight.altitudes[i % spec.flight.altitudes.length] ? 501 : 548,
        ])
      else events.push([i === 0 ? 0.1 : 0.93 + (i - 1) * 0.9167, 98, 183 + lane * 110])
      lane = course ? course[(i + 1) % course.length] : (lane + 1 + pick(2)) % 3
    }
  }
  if (mode === 'aim') {
    let t = 0,
      x = course?.[0] ?? 210
    for (const i of row) {
      while (Math.abs(210 + 149 * Math.sin(t * 2) - x) > 16) t += 0.02
      events.push([t, 'Space'])
      t += 0.62
      x = course ? course[(i + 1) % course.length] : 70 + pick(280)
    }
  }
  if (mode === 'echo') {
    const answer =
      course?.map((k) => String(k + 1)) || Array.from({ length: goal + 1 }, () => String(pick(4) + 1))
    let t = 0
    for (const i of row) {
      t += 0.65 * (i + 2) + 0.2 + (i === 0 ? 0 : 0.45)
      for (const k of answer.slice(0, i + 2)) {
        events.push([t, k])
        t += 0.21
      }
    }
  }
  if (mode === 'garden' || mode === 'pipes') {
    for (let i = 0; i < (mode === 'garden' ? 17 : 28); i++)
      events.push([0.2 + i * 0.45, 'Hint'], [0.42 + i * 0.45, 'Space'])
  }
  if (mode === 'pairs') {
    const cards = course || shuffle(Array.from({ length: 16 }, (_, i) => i % 8))
    let t = 0
    for (let i = 0; i < 8; i++)
      for (const card of [cards.indexOf(i), cards.lastIndexOf(i)]) {
        events.push([(t += 0.45), 82 + 85 * (card % 4), 158 + 85 * Math.floor(card / 4)])
      }
  }
  if (mode === 'math') {
    for (const i of row) {
      const a = 3 + pick(course?.[1] ?? 18),
        b = 1 + pick(course?.[2] ?? 9),
        n = [a + b, a - b, a * b][course?.[0] ?? pick(3)]
      const choices = shuffle([n, n + 1 + pick(4), n - 1 - pick(4)])
      events.push([0.8 + i * 0.92, String(choices.indexOf(n) + 1)])
    }
  }
  if (mode === 'rebound') {
    let [x, y, vx, vy] = course || [210, 177, 77, 231]
    for (let i = 0; i < goal * 240; i++) {
      x += vx / 60
      y += vy / 60
      if (x < 28 || x > 392) {
        x = Math.max(28, Math.min(x, 392))
        vx = -vx
      }
      if (y < 116) {
        y = 116
        vy = Math.abs(vy)
      }
      if (y >= 454 && vy > 0) {
        const pad = Math.max(53, Math.min(x, 367))
        events.push([i / 60 - 0.35, pad, 455])
        vy = -vy
        vx = Math.max(-185, Math.min(vx + (x - pad) * 2, 185))
      }
    }
  }
  if (mode === 'glider') {
    let y = 310,
      v = 0,
      gate = course?.[0] ?? 310,
      x = 425,
      wave = 0
    for (let i = 0; i < goal * 126; i++) {
      if (y > gate + 12 && v > 0) {
        events.push([i / 60, 'Space'])
        v = -152
      }
      v += 350 / 60
      y += v / 60
      x -= 181 / 60
      if (x <= 94) {
        x = 421
        gate = course ? course[++wave % course.length] : 238 + pick(144)
      }
    }
  }
  if (mode === 'balance' && course)
    return Array.from({ length: Math.abs(Math.round(course[0] / 46.2)) }, () => [
      0.02,
      course[0] < 0 ? 'ArrowRight' : 'ArrowLeft',
    ])
  if (mode === 'hanoi') return digits(pegRoute(course || [[3, 2, 1], [], []]))
  if (mode === 'route' && course) return arrows(lineRoute(course))
  if (mode === 'slide' && course)
    return [8, ...course.slice(0, -1)]
      .reverse()
      .map((i, k) => [0.18 + 0.43 * k, 96 + (i % 3) * 113, 186 + Math.floor(i / 3) * 113])
  if (mode === 'fuse' && course) return clearing(course)
  if (['maze', 'warehouse'].includes(mode) && spec.board) return arrows(mapRoute(spec.board, mode))
  if (mode === 'story' && spec.dialogue) {
    function choose(i) {
      if (i === 'won') return ''
      if (i === 'lost') return null
      for (const [j, [, next]] of spec.dialogue[i].choices.entries()) {
        const way = choose(next)
        if (way !== null) return String(j + 1) + way
      }
      return null
    }
    return digits(choose(0))
  }
  if (mode === 'voyage')
    return digits(Array.from({ length: goal }, (_, i) => ([4, 7, 10].includes(i) ? '231' : '31')).join(''))
  if (mode === 'maze') return arrows('DDRRDDLLDDRRRRUUUUUULLRRRRDDDDDD')
  if (mode === 'route') return arrows('RRDLLDRR')
  if (mode === 'picture')
    (spec.board || boards.picture)
      .join('')
      .split('')
      .forEach((v, i) => {
        if (v === '1') events.push([0.34 * events.length, 121 + (i % 5) * 58, 187 + Math.floor(i / 5) * 58])
      })
  return events.length ? events : replay[mode]
}

function pegRoute(start) {
  const queue = [[start, '']],
    seen = new Set(),
    count = start.flat().length
  for (const [pegs, route] of queue) {
    if (pegs[2].length === count) return route
    const key = JSON.stringify(pegs)
    if (seen.has(key)) continue
    seen.add(key)
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        if (i === j || !pegs[i].length || pegs[i].at(-1) > pegs[j].at(-1)) continue
        const next = pegs.map((stack) => stack.slice())
        next[j].push(next[i].pop())
        queue.push([next, route + (i + 1) + (j + 1)])
      }
  }
  return ''
}

function mapRoute(rows, id) {
  const n = rows.length,
    map = rows.join(''),
    maze = id === 'maze'
  const stars = [...map].flatMap((c, i) => (c === '*' ? [i] : []))
  const queue = [[map.indexOf(maze ? 'S' : 'P'), maze ? 0 : map.indexOf('B'), '']]
  const visited = new Set()
  for (const [p, mark, path] of queue) {
    if (maze ? mark === 7 && map[p] === 'E' : map[mark] === 'T') return path
    const key = p * 100 + mark
    if (visited.has(key)) continue
    visited.add(key)
    for (const [d, delta] of [-n, 1, n, -1].entries()) {
      const q = p + delta
      if (map[q] === '#') continue
      let moved = mark
      if (maze) {
        const i = stars.indexOf(q)
        if (i !== -1) moved = mark | (1 << i)
      } else if (q === mark) {
        if (map[q + delta] === '#') continue
        moved = q + delta
      }
      queue.push([q, moved, path + 'URDL'[d]])
    }
  }
  return ''
}

function lineRoute(rows) {
  const n = rows.length,
    map = rows.join(''),
    count = [...map].filter((c) => c !== '#').length
  const taken = new Set([0])
  function walk(p) {
    if (taken.size === count) return ''
    for (const [d, delta] of [-n, 1, n, -1].entries()) {
      const q = p + delta
      if (taken.has(q) || map[q] !== '.' || Math.abs((q % n) - (p % n)) > 1) continue
      taken.add(q)
      const path = walk(q)
      if (path !== null) return 'URDL'[d] + path
      taken.delete(q)
    }
    return null
  }
  return walk(0) || ''
}

function clearing(pattern) {
  const work = [...pattern],
    events = []
  for (let i = 0; i < 16; i++) {
    if (work[i] === null) continue
    const group = new Set([i])
    for (const p of group)
      for (const d of [-4, -1, 1, 4]) {
        if (work[p + d] === work[p] && (Math.abs(d) === 4 || Math.floor((p + d) / 4) === Math.floor(p / 4)))
          group.add(p + d)
      }
    if (group.size < 2) continue
    for (const j of group) work[j] = null
    events.push([0.43 * events.length, 82 + (i % 4) * 85, 172 + Math.floor(i / 4) * 85])
  }
  return events
}
