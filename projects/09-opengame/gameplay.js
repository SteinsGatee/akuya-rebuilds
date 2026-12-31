// This self-contained function is embedded in offline exports. Keep all helpers inside it.
export function createGameplay(api) {
  const {
    type,
    spec,
    layout,
    rand,
    pick,
    shuffle,
    rect,
    ellipse,
    dot,
    path,
    arc,
    star,
    spark,
    halo,
    text,
    planet,
    flower,
    runner,
    ink,
    paper,
    gold,
    sky,
    sky2,
    sun,
    rose,
    accent,
    sea,
    point,
    miss,
    score,
    setScore,
    say,
    feedback,
    fail,
    keys,
    describe,
  } = api
  const course = spec.course
  const { PI, sin, cos, min, max, abs, floor, hypot } = Math
  const tau = 2 * PI
  const clamp = (x, a, b) => max(a, min(b, x))
  const dirs = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']
  const steps = (n) => [-n, 1, n, -1]
  const digit = (key) => (/^[1-9]$/.test(key) ? Number(key) - 1 : -1)
  const colors = [accent, gold, rose, '#a995fc']
  function cell(x, y, n, top = 130, left = 40, w = 340) {
    if (x < left || y < top || x >= left + w || y >= top + w) return -1
    return floor(((y - top) * n) / w) * n + floor(((x - left) * n) / w)
  }
  function at(i, n, top = 130, left = 40, w = 340) {
    return [left + (((i % n) + 0.5) * w) / n, top + ((floor(i / n) + 0.5) * w) / n]
  }
  function panel(x, y, w, h, c = ink, r = 14) {
    rect(x - w / 2, y - h / 2 + 5, w, h, '#0a132e65', r)
    rect(x - w / 2, y - h / 2, w, h, c, r)
  }
  function buttons(labels, focus = -1, y = 395) {
    labels.forEach((label, i) => {
      const w = 350 / labels.length,
        x = 35 + w * (i + 0.5)
      panel(x, y, w - 9, 58, i === focus ? gold : ink)
      text(label, x, y, 21, i === focus ? ink : paper)
    })
  }
  function rowChoice(x, y, count, mid = 395) {
    if (abs(mid - y) > 40 || x < 35 || x >= 385) return -1
    return floor(((x - 35) * count) / 350)
  }
  function gridInput(n, choose, draw, top = 130, left = 40, w = 340) {
    let cursor = 0
    return {
      draw(t, intro) {
        draw(cursor, t, intro)
      },
      tap(x, y) {
        const i = cell(x, y, n, top, left, w)
        if (i >= 0) {
          cursor = i
          choose(i)
        }
      },
      key(k) {
        const d = dirs.indexOf(k)
        if (d >= 0) {
          const next = cursor + steps(n)[d]
          if (next >= 0 && next < n * n && (d % 2 === 0 || floor(next / n) === floor(cursor / n)))
            cursor = next
        } else if (k === ' ' || k === 'Enter') choose(cursor)
      },
    }
  }
  function space(key) {
    return key === ' ' || key === 'Enter'
  }
  function towerBlock(x, y, w, c) {
    rect(x - w / 2, y, w, 25, c, 4)
    rect(x - w / 2, y, w, 4, paper + '90', 2)
    for (let i = 0; i < floor(w / 25); i++) rect(x - w / 2 + 8 + i * 25, y + 10, 10, 9, ink + '9a', 2)
  }
  if (type === 'stack') {
    const levels = [{ x: 210, w: course?.[0] ?? 194 }]
    let phase = -PI / 2
    const current = () => levels.at(-1)
    const moving = () => 210 + 107 * sin(phase)
    const drop = () => {
      const x = moving(),
        { x: cx, w } = current()
      const overlap = w - abs(x - cx)
      if (overlap < 12) {
        miss(x, 350)
        phase = -PI / 2
        return
      }
      const perfect = abs(x - cx) < 10
      levels.push({ x: perfect ? cx : (x + cx) / 2, w: perfect ? w : overlap })
      phase = -PI / 2
      point(x, 350)
      if (perfect) say('边缘齐平！')
    }
    return {
      update(dt) {
        phase += dt * ((course?.[1] ?? 1.65) + score() * (course?.[2] ?? 0.055))
      },
      tap: drop,
      key(k) {
        if (space(k)) drop()
      },
      draw(t, intro) {
        const rows = intro
          ? [
              { x: 210, w: 220 },
              { x: 200, w: 200 },
              { x: 213, w: 172 },
              { x: 218, w: 160 },
            ]
          : levels.slice(-10)
        const y = 435 - rows.length * 26
        rect(34, 461, 352, 10, ink, 4)
        rows.forEach((r, i) => towerBlock(r.x, 435 - i * 26, r.w, colors[i % 4]))
        const x = intro ? 231 + 50 * sin(t) : moving(),
          w = intro ? 160 : current().w
        path(
          [
            [x - w / 2, 125],
            [x - w / 2, y],
            [x + w / 2, y],
            [x + w / 2, 125],
          ],
          paper + '45',
          1,
        )
        towerBlock(x, y - 42, w, gold)
        if (!intro) text('有效宽度 ' + Math.round(w), 210, 91, 17)
      },
    }
  }

  if (type === 'channel') {
    const { altitudes, radius } = spec.flight
    let lane = 1,
      level = 0,
      x = 0,
      y = 0,
      bank = 0,
      pitch = 0,
      elapsed = 0,
      progress = 0,
      wave = 0,
      flash = 0
    const horizontal = (i) => (i - 1) * 2.86
    const altitude = (i) => i * 2.52
    const names = ['左', '中', '右']
    let nextLane = 1
    const targets = []
    function gate(i) {
      if (course) nextLane = course[i % course.length]
      else if (i > 0) nextLane = (nextLane + pick(2) + 1) % 3
      const h = altitudes[i % altitudes.length]
      return { x: horizontal(nextLane), y: altitude(h), lane: nextLane, level: h }
    }
    for (let i = 0; i < 3; i++) targets.push(gate(i))
    function choose(x, y) {
      lane = clamp(floor((x - 12) / 132), 0, 2)
      level = Number(y < 280 || (y >= 478 && y < 526))
    }
    function update(dt) {
      const beforeX = x,
        beforeY = y
      const ease = 1 - Math.exp(-8.5 * dt)
      x += (horizontal(lane) - x) * ease
      y += (altitude(level) - y) * ease
      bank += (-clamp(((x - beforeX) / dt) * 0.044, -0.65, 0.65) - bank) * (1 - Math.exp(-12 * dt))
      pitch += (clamp(((y - beforeY) / dt) * 0.034, -0.38, 0.38) - pitch) * (1 - Math.exp(-11 * dt))
      elapsed += dt
      flash = max(0, flash - dt * 2.9)
      const step = dt / 1.48
      progress += step
      if (progress < 1) return
      // Check the plane's centre at the exact Z crossing, not at the input destination.
      const u = clamp(1 - (progress - 1) / step, 0, 1)
      const dx = beforeX + (x - beforeX) * u - targets[0].x,
        dy = beforeY + (y - beforeY) * u - targets[0].y
      const distance = hypot(dx, dy)
      if (distance < radius * 0.67) {
        point(210 + x * 28, 421 - y * 26)
        say(distance < 0.24 ? '精准穿环' : '穿环成功')
        flash = 1
      } else miss(210 + x * 28, 421 - y * 26)
      wave++
      progress -= 1
      targets.shift()
      targets.push(gate(wave + 2))
    }
    return {
      tap: choose,
      move: choose,
      key(key) {
        if (key === 'ArrowLeft') lane = max(0, lane - 1)
        if (key === 'ArrowRight') lane = min(2, lane + 1)
        if (key === 'ArrowUp') level = 1
        if (key === 'ArrowDown') level = 0
      },
      update,
      draw(t, intro, playing) {
        const target = targets[0]
        const state = {
          intro,
          x,
          y,
          roll: bank,
          pitch,
          elapsed: intro ? t : elapsed,
          targets,
          progress,
          flight: (wave + progress) * 20,
          flash,
        }
        const ring = api.flight.show(api.context, state)
        if (!playing) return
        const next = names[target.lane] + (target.level ? '上' : '下')
        const selected = names[lane] + (level ? '上' : '下')
        describe('当前 ' + selected + '，下一门 ' + next + '，第 ' + (wave + 1) + ' 环')
        rect(127, 69, 166, 37, '#0e193fbd', 18)
        text('下一门  ' + next + '  ·  ' + (wave + 1), 210, 87, 17, gold)
        rect(133, 110, 154, 4, '#ffffff53', 2)
        rect(133, 110, 154 * progress, 4, gold, 2)
        if (ring.x < 4 || ring.x > 416)
          text(ring.x < 4 ? '◀' : '▶', ring.x < 4 ? 21 : 399, clamp(ring.y, 150, 447), 28, gold)
        for (let l = 0; l < 2; l++)
          for (let i = 0; i < 3; i++) {
            const left = 14 + i * 132,
              top = 481 + (1 - l) * 47
            const goal = target.lane === i && target.level === l,
              here = lane === i && level === l
            rect(left, top, 128, 42, goal ? gold : here ? accent : '#1018319c', 10)
            text(
              (goal ? '✦ ' : '') + names[i] + (l ? '上' : '下') + (here ? ' · 飞机' : ''),
              left + 64,
              top + 21,
              here || goal ? 16 : 14,
              here || goal ? ink : paper,
            )
          }
      },
    }
  }
  if (type === 'glider') {
    let y = 310,
      velocity = 0,
      x = 425,
      center = course?.[0] ?? 310,
      wave = 0
    function flap() {
      velocity = -152
    }
    return {
      tap: flap,
      key(k) {
        if (space(k) || k === 'ArrowUp') flap()
      },
      update(dt) {
        velocity += 350 * dt
        y += velocity * dt
        if (y < 114 || y > 478) {
          y = clamp(y, 115, 477)
          velocity = 0
          miss(93, y)
          return
        }
        x -= 181 * dt
        if (x <= 94) {
          if (abs(center - y) < 72) point(93, y)
          else miss(93, y)
          x = 421
          center = course ? course[++wave % course.length] : 238 + pick(144)
        }
      },
      draw(t, intro) {
        const u = intro ? 280 : x,
          b = intro ? 205 : 94,
          v = intro ? 278 + 12 * sin(t) : y
        for (const d of [-1, 1]) {
          rect(u - 18, d === -1 ? 84 : center + 88, 36, d === -1 ? center - 171 : 436 - center, ink, 8)
          ellipse(u, center + d * 88, 26, 9, accent)
          ellipse(u, center + d * 86, 19, 4, paper)
        }
        star(u, center, 19)
        for (const d of [-1, 1])
          path(
            [
              [b + 13 * d, v - 3],
              [b + 8 * d, v + 23],
            ],
            paper,
            2,
          )
        ellipse(b, v - 14, 28, 33, rose)
        ellipse(b, v - 14, 13, 33, gold)
        panel(b, v + 29, 28, 19, ink, 4)
        describe('气球高度 ' + Math.round(v) + '，缺口中心 ' + center)
      },
    }
  }
  if (type === 'aim') {
    let phase = 0,
      target = course?.[0] ?? 210,
      bolt = null,
      wave = 0
    const x = () => 210 + 149 * sin(phase)
    function shoot() {
      if (!bolt) bolt = { x: x(), y: 423 }
    }
    return {
      tap: shoot,
      key(k) {
        if (space(k)) shoot()
      },
      update(dt) {
        phase += dt * 2
        if (!bolt) return
        bolt.y -= 850 * dt
        if (bolt.y > 189) return
        const hit = abs(bolt.x - target) < 34
        bolt = null
        if (hit) {
          point(target, 178)
          target = course ? course[++wave % course.length] : 70 + pick(280)
        } else miss(x(), 178)
      },
      draw(t, intro) {
        const a = intro ? 210 + 60 * sin(t * 2) : x()
        halo(target, 179, 66, gold)
        for (let i = 0; i < 3; i++) dot(target, 179, 37 - 10 * i, i % 2 ? ink : gold)
        spark(target, 179, 10, ink)
        path(
          [
            [a, 202],
            [a, 431],
          ],
          accent + '88',
          2,
        )
        for (const i of [-1, 1])
          path(
            [
              [a, 390],
              [a + i * 28, 439],
              [a, 429],
            ],
            i === 1 ? accent : paper,
          )
        if (bolt)
          path(
            [
              [bolt.x, bolt.y],
              [bolt.x, bolt.y + 41],
            ],
            gold,
            6,
          )
        describe('目标 ' + target + '，瞄准线 ' + Math.round(a))
      },
    }
  }

  if (type === 'rebound') {
    let [x, y, vx, vy] = course || [210, 177, 77, 231],
      pad = 210
    const move = (x) => {
      pad = clamp(x, 53, 367)
    }
    return {
      tap: move,
      move,
      key(k) {
        if (k === 'ArrowLeft') move(pad - 23)
        if (k === 'ArrowRight') move(pad + 23)
      },
      update(dt) {
        if (keys.has(1) || keys.has(3)) move(pad + (keys.has(1) ? 1 : -1) * 290 * dt)
        x += vx * dt
        y += vy * dt
        if (x < 28 || x > 392) {
          x = clamp(x, 28, 392)
          vx = -vx
        }
        if (y < 116) {
          y = 116
          vy = abs(vy)
        }
        if (y >= 454 && vy > 0) {
          if (abs(pad - x) < 65) {
            vy = -vy
            vx = clamp(vx + (x - pad) * 2, -185, 185)
            point(x, y)
          } else {
            miss(x, y)
            x = 210
            y = 180
            vx = pick(2) ? 81 : -81
          }
        }
      },
      draw(t, intro) {
        for (const x0 of [12, 408]) rect(x0 - 3, 105, 6, 390, accent + '66', 3)
        const a = intro ? 210 + 75 * cos(t) : x,
          b = intro ? 284 + 94 * sin(t) : y
        halo(a, b, 52, accent)
        dot(a, b, 15, paper)
        dot(a - 3, b - 4, 6, accent)
        panel(intro ? 210 : pad, 473, 111, 20, accent)
        describe('光球位置 ' + Math.round(a) + '，挡板位置 ' + Math.round(pad))
      },
    }
  }
  if (type === 'balance') {
    let x = 0,
      v = 0,
      tilt = 0,
      hold = 0,
      t = 0
    const [wind, power, frequency] = course || [46, 34, 2]
    function adjust(d) {
      tilt = clamp(tilt + d * 0.11, -0.42, 0.42)
    }
    return {
      tap(px) {
        adjust(px < 210 ? -1 : 1)
      },
      key(k) {
        if (k === 'ArrowLeft' || k === 'ArrowRight') adjust(k === 'ArrowLeft' ? -1 : 1)
      },
      update(dt) {
        t += dt
        v += (tilt * 420 + power * sin(frequency * t) + wind) * dt
        v *= Math.exp(-0.69 * dt)
        x += v * dt
        if (abs(x) > 159) {
          miss(210 + x, 323)
          x = v = tilt = hold = 0
          return
        }
        if (abs(x) < 55) hold += dt
        if (hold >= 1) {
          hold -= 1
          point(210 + x, 280)
        }
      },
      draw(t, intro) {
        const slope = intro ? 0.23 * sin(t) : tilt
        path(
          [
            [210, 320],
            [160, 427],
            [260, 427],
          ],
          ink,
        )
        path(
          [
            [41, 320 - 169 * slope],
            [379, 320 + 169 * slope],
          ],
          paper,
          12,
        )
        path(
          [
            [155, 320 - 55 * slope],
            [265, 320 + 55 * slope],
          ],
          accent,
          14,
        )
        for (const d of [-1, 1]) rect(210 + 55 * d, 283 + 55 * d * slope, 2, 29, paper)
        halo(210 + x, 289 + x * slope, 46, gold)
        dot(210 + x, 290 + x * slope, 23, gold)
        dot(204 + x, 283 + x * slope, 7, paper)
        arc(210, 390, 23, -PI / 2, -PI / 2 + hold * tau, accent, 6)
        text('−', 65, 419, 31)
        text('+', 355, 419, 31)
        describe('球偏移 ' + Math.round(x) + '，倾角 ' + Math.round(tilt * 100))
      },
    }
  }
  if (type === 'tower') {
    let row = 1,
      enemy = course?.[0] ?? 1,
      x = 390,
      hp = 5,
      cool = 0,
      wave = 0
    return {
      key(k) {
        if (k === 'ArrowUp') row = max(0, row - 1)
        if (k === 'ArrowDown') row = min(2, row + 1)
      },
      tap(px, py) {
        row = clamp(floor((py - 128) / 110), 0, 2)
      },
      update(dt) {
        cool = max(0, cool - dt)
        x -= 172 * dt
        if (!cool && row === enemy) {
          cool = 0.18
          hp--
        }
        if (x < 64 || hp === 0) {
          if (hp === 0) point(x, 183 + enemy * 110)
          else miss(65, 183 + enemy * 110)
          x = 398
          hp = 5
          enemy = course ? course[++wave % course.length] : (enemy + 1 + pick(2)) % 3
        }
      },
      draw(t, intro) {
        for (let i = 0; i < 3; i++) {
          const y = 183 + 110 * i
          panel(210, y, 372, 87, i === row ? accent + '77' : ink + 'bd')
          if (row === i) {
            panel(59, y, 42, 47, accent)
            rect(66, y - 6, 32, 12, gold, 4)
            if (cool > 0.12 && row === enemy)
              path(
                [
                  [94, y],
                  [x, y],
                ],
                gold,
                5,
              )
          }
          if (i === enemy || intro) {
            const a = intro ? 279 + 38 * sin(t + i) : x
            dot(a, y, 25, rose)
            dot(a - 6, y - 5, 5, ink)
            dot(a + 6, y - 5, 5, ink)
            rect(a - 21, y - 33, (42 * hp) / 5, 4, gold)
          }
        }
        describe('炮塔 ' + (row + 1) + '，目标 ' + (enemy + 1))
      },
    }
  }

  if (type === 'echo') {
    const sequence = course || Array.from({ length: spec.goal + 1 }, () => pick(4))
    let phase = 0,
      guess = 0,
      flashed = -1,
      hold = 0
    const count = () => score() + 2
    const watching = () => phase < count() * 0.65
    function press(i) {
      if (watching() || i < 0 || i > 3) return
      if (sequence[guess] !== i) {
        guess = 0
        phase = 0
        say('再看一遍')
        return
      }
      flashed = i
      hold = 0.2
      feedback(...at(i, 2, 150, 74, 272), true)
      guess++
      if (guess === count()) {
        point(210, 301)
        phase = -0.45
        hold = 0
        guess = 0
      }
    }
    return {
      tap(x, y) {
        press(cell(x, y, 2, 150, 74, 272))
      },
      key(k) {
        press(digit(k))
      },
      update(dt) {
        phase += dt
        hold = max(0, hold - dt)
      },
      draw(t, intro) {
        const showId =
          watching() && phase >= 0 && phase % 0.65 < 0.48
            ? sequence[floor(phase / 0.65)]
            : hold
              ? flashed
              : -1
        for (let i = 0; i < 4; i++) {
          const [x, y] = at(i, 2, 150, 74, 272)
          panel(x, y, 123, 123, i === showId ? paper : colors[i] + 'b9', 25)
          text(i + 1, x, y, 41, ink)
        }
        if (!intro)
          text(
            watching() ? '先看 ' + count() + ' 次' : '请按顺序重放 · ' + guess + ' / ' + count(),
            210,
            465,
            19,
          )
        describe(watching() ? (showId >= 0 ? '亮起 ' + (showId + 1) : '等待下一次') : '轮到你')
      },
    }
  }

  if (type === 'hanoi') {
    const pegs = course ? course.map((list) => list.slice()) : [[3, 2, 1], [], []]
    let chosen = -1
    const press = (i) => {
      if (i < 0 || i > 2) return
      if (chosen === -1) {
        if (pegs[i].length) chosen = i
        return
      }
      if (!pegs[i].length || pegs[chosen].at(-1) < pegs[i].at(-1)) pegs[i].push(pegs[chosen].pop())
      else if (chosen !== i) say('大盘不能压小盘')
      chosen = -1
      setScore(pegs[2].length)
    }
    return {
      key(k) {
        press(digit(k))
      },
      tap(x) {
        press(floor(x / 140))
      },
      draw() {
        for (let i = 0; i < 3; i++) {
          const x = 78 + i * 132
          rect(x - 4, 216, 8, 166, paper + '9d', 4)
          panel(x, 393, 116, 19, i === 2 ? gold : ink)
          pegs[i].forEach((n, j) => {
            const y = 366 - j * 33 - (chosen === i && j === pegs[i].length - 1 ? 52 : 0)
            panel(x, y, 31 + n * 27, 28, colors[n - 1], 8)
          })
          text(i + 1, x, 429, 19)
        }
      },
    }
  }

  if (type === 'picture') {
    const rows = layout
    const marks = Array(25).fill(false)
    const clues = (line) =>
      line
        .split('0')
        .filter(Boolean)
        .map((x) => x.length)
        .join(' ') || '0'
    const row = (i) =>
      marks
        .slice(i * 5, i * 5 + 5)
        .map(Number)
        .join('')
    const col = (i, fn) => Array.from({ length: 5 }, (_, j) => fn(j)[i]).join('')
    const target = Array.from({ length: 5 }, (_, i) => [clues(rows[i]), clues(col(i, (j) => rows[j]))])
    function flip(i) {
      marks[i] = !marks[i]
      const valid = target.filter(([a, b], i) => a === clues(row(i)) && b === clues(col(i, row))).length
      setScore(valid)
    }
    return gridInput(
      5,
      flip,
      (cursor, t, intro) => {
        for (let i = 0; i < 25; i++) {
          const [x, y] = at(i, 5, 158, 92, 290)
          panel(x, y, 51, 51, marks[i] || (intro && rows[floor(i / 5)][i % 5] === '1') ? accent : ink, 8)
          if (i === cursor && !intro) dot(x, y, 6, gold)
        }
        if (!intro)
          target.forEach(([a, b], i) => {
            text(a, 48, 187 + 58 * i, 16)
            b.split(' ').forEach((n, j) =>
              text(n, 121 + 58 * i, 139 - (b.split(' ').length - j - 1) * 19, 17),
            )
          })
      },
      158,
      92,
      290,
    )
  }
  if (type === 'warehouse') {
    const map = layout.join('')
    let player = map.indexOf('P'),
      box = map.indexOf('B')
    const shift = (d) => {
      const step = steps(7)[d],
        next = player + step
      if (map[next] === '#') return
      if (next === box) {
        if (map[next + step] === '#') return
        box += step
      }
      player = next
      if (map[box] === 'T') point(...at(box, 7))
    }
    return {
      key(k) {
        if (dirs.includes(k)) shift(dirs.indexOf(k))
      },
      tap(x, y) {
        const d = steps(7).indexOf(cell(x, y, 7) - player)
        if (d >= 0) shift(d)
      },
      draw() {
        for (let i = 0; i < 49; i++) {
          const [x, y] = at(i, 7)
          panel(x, y, 45, 43, map[i] === '#' ? sky2 : ink + 'bd', 5)
          if (map[i] === 'T') star(x, y, 20)
          if (i === box) {
            panel(x, y, 38, 37, '#c27653', 4)
            path(
              [
                [x - 14, y - 13],
                [x + 14, y + 13],
              ],
              gold,
              5,
            )
            path(
              [
                [x + 14, y - 13],
                [x - 14, y + 13],
              ],
              gold,
              5,
            )
          }
          if (i === player) {
            dot(x, y, 17, accent)
            dot(x - 5, y, 3, ink)
            dot(x + 5, y, 3, ink)
          }
        }
      },
    }
  }
  if (type === 'route') {
    const route = [0],
      n = course?.length || 3,
      mask = course?.join('') || 'S........'
    setScore(1)
    const visit = (i) => {
      if (i < 0 || i >= n * n || mask[i] === '#') return
      const last = route.at(-1)
      if (i === route.at(-2)) route.pop()
      else if (!route.includes(i) && abs((last % n) - (i % n)) + abs(floor(last / n) - floor(i / n)) === 1)
        route.push(i)
      setScore(route.length)
    }
    return {
      tap(x, y) {
        visit(cell(x, y, n))
      },
      move(x, y) {
        visit(cell(x, y, n))
      },
      key(k) {
        const d = dirs.indexOf(k)
        if (d >= 0) visit(route.at(-1) + steps(n)[d])
      },
      draw() {
        if (route.length > 1)
          path(
            route.map((i) => at(i, n)),
            accent,
            7,
          )
        for (let i = 0; i < n * n; i++) {
          if (mask[i] === '#') continue
          const [x, y] = at(i, n)
          dot(x, y, 26, ink)
          if (route.includes(i)) star(x, y, 20, i === route.at(-1) ? gold : accent)
          else spark(x, y, 13, paper)
        }
      },
    }
  }
  if (type === 'fuse') {
    const board = course ? course.slice() : [0, 0, 1, 1, 2, 2, 0, 0, 1, 1, 3, 3, 2, 2, 1, 1]
    const order = shuffle([0, 1, 2, 3])
    function clear(first) {
      const kind = board[first]
      if (kind === null) return
      const queue = new Set([first])
      for (const i of queue)
        for (const d of steps(4)) {
          const j = i + d
          if (board[j] === kind && (abs(d) === 4 || floor(j / 4) === floor(i / 4))) queue.add(j)
        }
      if (queue.size < 2) {
        say('找一组相连的珍珠')
        return
      }
      for (const i of queue) board[i] = null
      for (let x = 0; x < 4; x++) {
        const column = board.filter((v, i) => i % 4 === x && v !== null)
        for (let y = 3; y >= 0; y--) board[x + 4 * y] = column.pop() ?? null
      }
      feedback(...at(first, 4), true)
      setScore(board.filter((v) => v === null).length)
    }
    return gridInput(4, clear, (cursor) => {
      board.forEach((v, i) => {
        const [x, y] = at(i, 4)
        panel(x, y, 73, 73, i === cursor ? paper : ink)
        if (v !== null) {
          dot(x, y, 27, colors[order[v]])
          dot(x - 8, y - 9, 7, paper)
          text(v + 1, x, y + 4, 14, ink)
        }
      })
    })
  }

  if (type === 'slide') {
    const tiles = [1, 2, 3, 4, 5, 6, 7, 8, 0]
    let empty = 8
    const move = (i) => {
      if (i < 0 || i > 8 || abs((empty % 3) - (i % 3)) + abs(floor(empty / 3) - floor(i / 3)) !== 1) return
      tiles[empty] = tiles[i]
      tiles[i] = 0
      empty = i
    }
    const start = course || [7, 4, 3, 6, 7, 4, 5, 8]
    start.forEach(move)
    function slide(i) {
      move(i)
      setScore(tiles.filter((v, j) => v && v === j + 1).length)
    }
    return {
      tap(x, y) {
        slide(cell(x, y, 3))
      },
      key(k) {
        const d = dirs.indexOf(k)
        if (d >= 0) slide(empty + steps(3)[d])
      },
      draw() {
        tiles.forEach((n, i) => {
          const [x, y] = at(i, 3)
          panel(x, y, 101, 101, n === i + 1 ? accent : n ? ink : sky + '55', 16)
          if (n) text(n, x, y, 34, n === i + 1 ? ink : paper)
        })
      },
    }
  }

  if (type === 'math') {
    let a, b, op, answers, answer
    const problem = () => {
      a = 3 + pick(course?.[1] ?? 18)
      b = 1 + pick(course?.[2] ?? 9)
      op = course?.[0] ?? pick(3)
      answer = [a + b, a - b, a * b][op]
      answers = shuffle([answer, answer + 1 + pick(4), answer - 1 - pick(4)])
    }
    problem()
    function solve(i) {
      if (i < 0 || i >= 3) return
      if (answers[i] === answer) {
        point(210, 265)
        problem()
      } else say('再算一次')
    }
    return {
      tap(x, y) {
        solve(rowChoice(x, y, 3))
      },
      key(k) {
        solve(digit(k))
      },
      draw() {
        panel(210, 273, 320, 130, ink, 24)
        text(a + ' ' + ['+', '−', '×'][op] + ' ' + b + ' = ?', 210, 271, 40, gold)
        buttons(answers)
        describe(a + ' ' + ['+', '-', '×'][op] + ' ' + b + ' 选项 ' + answers.join(' '))
      },
    }
  }

  if (type === 'story') {
    let node = 0
    function choose(i) {
      if (i < 0 || i > 1) return
      const next = layout[node].choices[i][1]
      if (next === 'lost') fail('错过了约定')
      else if (next === 'won') setScore(spec.goal)
      else {
        node = next
        setScore(min(spec.goal - 1, score() + 1))
      }
    }
    return {
      tap(x, y) {
        choose(rowChoice(x, y, 2, 427))
      },
      key(k) {
        choose(digit(k))
      },
      draw(t) {
        planet(294, 202, 44, t)
        runner(102, 268, 1.36, t)
        panel(210, 331, 365, 106, ink)
        const chars = [...layout[node].line]
        const mid = chars.length > 16 ? 314 : 331
        text(chars.slice(0, 16).join(''), 210, mid, 19)
        if (chars.length > 16) text(chars.slice(16).join(''), 210, 345, 19)
        const labels = layout[node].choices.map((option) => option[0])
        labels.forEach((label, i) => {
          panel(i ? 298 : 122, 427, 167, 58, accent)
          text(label, i ? 298 : 122, 427, min(20, 145 / label.length), ink)
        })
        describe(layout[node].line + ' ' + labels.join('，'))
      },
    }
  }
  if (type === 'voyage') {
    let water = 4,
      food = 3,
      storm = !!course?.[0]
    function choose(i) {
      if (i < 0 || i > 2) return
      if (i === 0) {
        const cost = storm ? 2 : 1
        if (water < cost) {
          say('先补水')
          return
        }
        water -= cost
        point(210, 277)
        storm = course ? !!course[score()] : score() % 2 === 1
      } else if (i === 1) {
        if (food === 0) {
          say('营地没有补给了')
          return
        }
        water = min(5, water + 3)
        food--
      } else storm = false
    }
    return {
      tap(x, y) {
        choose(rowChoice(x, y, 3, 430))
      },
      key(k) {
        choose(digit(k))
      },
      draw(t) {
        dot(300, 220, 44, gold)
        path(
          [
            [0, 310],
            [90, 247],
            [220, 293],
            [333, 228],
            [420, 291],
            [420, 365],
            [0, 365],
          ],
          '#bd6c59',
        )
        path(
          [
            [0, 339],
            [125, 295],
            [303, 336],
            [420, 277],
            [420, 365],
            [0, 365],
          ],
          '#f2bf75',
        )
        runner(59 + (score() * 290) / spec.goal, 330, 0.89, t)
        for (let i = 1; i <= spec.goal; i++)
          star(59 + (i * 290) / spec.goal, 324, 11, i <= score() ? accent : paper)
        panel(210, 187, 291, 50, ink)
        text(
          '水 ' + water + '   补给 ' + food + '   ' + (storm ? '沙暴' : '晴天'),
          210,
          188,
          19,
          storm ? gold : paper,
        )
        buttons(['前进', '补水', '扎营'], -1, 430)
      },
    }
  }
  return null
}
