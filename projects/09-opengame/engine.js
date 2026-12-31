// Standalone browser source. No imports, network, time-dependent seeds or assets.
export function launch(spec, mode, colors, layout, createGameplay, headless = false, makeFlight) {
  const $ = (selector) => document.querySelector(selector)
  const screen = headless ? null : $('#stage'),
    canvas = headless ? null : $('canvas'),
    g = canvas?.getContext('2d')
  const { cos, sin, PI, floor, abs, min, max, hypot } = Math
  const tau = 2 * PI,
    W = 420,
    H = 640
  const { accent, sky, sky2, ink, sea, sun } = colors
  const gold = '#ffdc72',
    paper = '#fff9e8',
    rose = '#ff897d'
  const type = spec.mode
  const course = spec.course
  const action = ['catch', 'jump', 'orbit', 'tap'].includes(type) || Boolean(mode.rate)
  let extra, bonus, misses, triggered, reason
  const picture = !headless && spec.image ? new Image() : null
  if (!headless && spec.cta) {
    $('#cta').href = spec.cta.url
    $('#cta').textContent = spec.cta.label
  }
  if (!headless && spec.orientation === 'landscape') document.body.classList.add('wide')
  function describe(label) {
    if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label)
  }
  function events() {
    if (state !== 'play') return
    for (const [i, trigger] of (spec.rules || []).entries()) {
      if (triggered.has(i)) continue
      const ready =
        trigger.on === 'score'
          ? score >= trigger.at
          : trigger.on === 'miss'
            ? misses >= trigger.at
            : time <= trigger.at
      if (!ready) continue
      triggered.add(i)
      if (trigger.give === 'time') {
        bonus += trigger.value
        time += trigger.value
        say('额外 ' + trigger.value + ' 秒')
      }
      if (trigger.give === 'life') {
        life = Math.min(6, life + trigger.value)
        say('补充机会')
      }
      if (trigger.give === 'message') say(trigger.value)
    }
  }
  const speed = spec.speed / 100
  const reduced = headless ? { matches: true } : matchMedia('(prefers-reduced-motion: reduce)')
  let flight
  if (type === 'channel' && !headless) {
    try {
      flight = makeFlight(spec, canvas, reduced.matches)
    } catch (error) {
      $('#prompt').textContent = error.message
      $('#play').hidden = true
      screen.dataset.state = 'unavailable'
      return
    }
    screen.dataset.renderer = 'webgl2'
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) flight.dispose()
    })
  }
  const dirs = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ]
  const arrows = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']
  const clamp = (x, a, b) => max(a, min(b, x))
  const keys = new Set()
  const mod = (x, n) => ((x % n) + n) % n
  const cellCount = { garden: 4, pairs: 4, pipes: 5, tap: 3 }
  const grid = cellCount[type]
  const tile = grid ? 340 / grid : 0,
    top = 116
  if (!headless) {
    document.title = spec.title
    canvas.setAttribute('aria-label', spec.title + '，' + mode.keys)
    screen.style.setProperty('--accent', accent)
    screen.style.setProperty('--ink', ink)
    screen.style.setProperty('--sky', sky)
    g.scale(2, 2)
  }
  let state = 'ready',
    score,
    life,
    time,
    elapsed,
    seed,
    dust,
    cursor,
    hint,
    board,
    solution,
    selected,
    pending
  let hero, targets, spawn, tick, ring, angle, streak, goal, highlight, maze, player, stars, lit
  let raf,
    last = 0,
    clock = 0,
    flash = 0,
    tip = '',
    tipLeft = 0
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const pick = (n) => floor(rand() * n)
  const distance = (a, b) => Math.abs(mod(a - b + PI, tau) - PI)
  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = pick(i + 1)
      ;[list[i], list[j]] = [list[j], list[i]]
    }
    return list
  }
  function rect(x, y, w, h, c, r = 0) {
    g.fillStyle = c
    g.beginPath()
    if (r) g.roundRect(x, y, w, h, r)
    else g.rect(x, y, w, h)
    g.fill()
  }
  function ellipse(x, y, rx, ry, c) {
    g.fillStyle = c
    g.beginPath()
    g.ellipse(x, y, rx, ry, 0, 0, tau)
    g.fill()
  }
  const dot = (x, y, r, c) => ellipse(x, y, r, r, c)
  function path(points, c, width = 0) {
    g.beginPath()
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
    if (width) {
      g.strokeStyle = c
      g.lineWidth = width
      g.lineCap = 'round'
      g.lineJoin = 'round'
      g.stroke()
    } else {
      g.closePath()
      g.fillStyle = c
      g.fill()
    }
  }
  function arc(x, y, r, a, b, c, width) {
    g.strokeStyle = c
    g.lineWidth = width
    g.lineCap = 'round'
    g.beginPath()
    g.arc(x, y, r, a, b)
    g.stroke()
  }
  function text(value, x, y, size, c = paper) {
    g.font = 'bold ' + size + 'px system-ui,sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = c
    g.fillText(value, x, y)
  }
  function icon(x, y, scale, angle, fn) {
    g.save()
    g.translate(x, y)
    g.rotate(angle)
    g.scale(scale, scale)
    fn()
    g.restore()
  }
  function star(x, y, r, c = gold, spin = 0) {
    if (picture?.naturalWidth) {
      g.drawImage(picture, x - r, y - r, r * 2, r * 2)
      return
    }
    if (spec.sprite) {
      const palette = [null, paper, accent, gold, rose, ink],
        step = r / 6
      spec.sprite.forEach((row, j) =>
        [...row].forEach((value, i) => {
          if (value !== '0')
            rect(x - r + i * step, y - r + j * step, Math.ceil(step), Math.ceil(step), palette[value])
        }),
      )
      return
    }
    const pts = []
    for (let i = 0; i < 10; i++) {
      const a = (i * PI) / 5 - PI / 2 + spin,
        d = i % 2 === 0 ? r : r * 0.49
      pts.push([x + cos(a) * d, y + sin(a) * d])
    }
    path(pts, c)
    dot(x - r * 0.17, y - r * 0.23, r * 0.09, paper)
  }
  function spark(x, y, r, c = paper) {
    path(
      [
        [x, y - r],
        [x + r * 0.23, y - r * 0.23],
        [x + r, y],
        [x + r * 0.21, y + r * 0.2],
        [x, y + r],
        [x - r * 0.24, y + r * 0.24],
        [x - r, y],
        [x - r * 0.2, y - r * 0.2],
      ],
      c,
    )
  }
  function halo(x, y, r, c) {
    const gradient = g.createRadialGradient(x, y, 1, x, y, r)
    gradient.addColorStop(0, c + '8a')
    gradient.addColorStop(1, c + '00')
    dot(x, y, r, gradient)
  }
  function world(t) {
    const bg = g.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, sky)
    bg.addColorStop(0.61, sky2)
    bg.addColorStop(1, ink)
    rect(0, 0, W, H, bg)
    for (let i = 0; i < 55; i++) {
      const x = mod(i * 157 + 13, 419),
        y = mod(i * i * 13 + 47, 379)
      dot(x, y, 0.9 + 0.7 * sin(t + i), paper + '99')
      if (i % 10 === 0) spark(x, y, 3 + 1.5 * cos(t + i), paper)
    }
    const day = type === 'catch' || type === 'jump'
    if (day) {
      const x = 306,
        y = 229
      halo(x, y, 116, sun)
      dot(x, y, 55, sun)
      if (type === 'catch') dot(x + 17, y - 14, 45, sky2)
      for (let j = 0; j < 4; j++) {
        const x = mod(t * 6 + j * 167, 625) - 100,
          y = 193 + 32 * j
        ellipse(x, y, 56, 11, '#fff8e52b')
        ellipse(x - 12, y - 8, 27, 11, '#fff8e52b')
      }
      for (let i = 0; i < 7; i++) {
        const x = i * 78 - 17
        path(
          [
            [x - 102, 390],
            [x - 22, 307 + 25 * cos(i)],
            [x + 6, 288 + 24 * cos(i)],
            [x + 103, 390],
          ],
          i % 2 ? sky + 'bb' : sky + '77',
        )
      }
      rect(0, 379, W, 261, sea)
      if (type === 'catch') {
        path(
          [
            [0, 358],
            [46, 332],
            [97, 353],
            [145, 385],
            [0, 385],
          ],
          ink,
        )
        path(
          [
            [38, 345],
            [44, 273],
            [62, 273],
            [68, 345],
          ],
          paper,
        )
        path(
          [
            [41, 308],
            [42, 292],
            [64, 292],
            [65, 308],
          ],
          rose,
        )
        rect(37, 270, 32, 7, ink)
        rect(43, 250, 20, 20, gold)
        path(
          [
            [34, 250],
            [53, 236],
            [71, 250],
          ],
          rose,
        )
        halo(53, 260, 36, gold)
        path(
          [
            [56, 257],
            [263, 226 + 18 * sin(t)],
            [269, 289 + 22 * sin(t)],
            [56, 267],
          ],
          '#fff3ab18',
        )
      }
      for (let i = 0; i < 36; i++) {
        const x = mod(i * 119 - 8 * t, 445) - 15,
          y = 388 + mod(i * 53, 237)
        rect(x, y, 10 + 14 * sin(i) * sin(i), 2, accent + '45', 2)
      }
    } else {
      halo(322, 132, 174, sky2)
      for (let i = 0; i < 6; i++) ellipse(43 + i * 82, 619 + 28 * cos(i + 0.1 * t), 114, 86, ink + '52')
    }
  }
  function boat(x, y, s, t) {
    icon(x, y, s, 0.055 * sin(2.4 * t), () => {
      ellipse(0, 18, 56, 6, accent + '62')
      rect(-3, -54, 5, 63, paper, 2)
      path(
        [
          [-7, -50],
          [-41, -10],
          [-7, -10],
        ],
        paper,
      )
      path(
        [
          [3, -42],
          [27, -10],
          [3, -10],
        ],
        accent,
      )
      path(
        [
          [0, -57],
          [25, -51],
          [0, -44],
        ],
        rose,
      )
      path(
        [
          [-53, -4],
          [51, -4],
          [32, 17],
          [-37, 17],
        ],
        '#ec7049',
      )
      path(
        [
          [-53, -4],
          [51, -4],
          [46, 2],
          [-48, 2],
        ],
        gold,
      )
      for (const x of [-23, -4, 15]) dot(x, 9, 3, ink)
      path(
        [
          [-47, 14],
          [-22, 20],
          [0, 16],
          [24, 22],
          [48, 15],
        ],
        paper,
        3,
      )
    })
  }
  function rock(x, y, s) {
    icon(x, y, s, 0, () => {
      path(
        [
          [-19, 9],
          [-16, -9],
          [-3, -20],
          [15, -13],
          [21, 6],
          [9, 17],
          [-9, 16],
        ],
        ink,
      )
      path(
        [
          [-16, -9],
          [-3, -20],
          [15, -13],
          [6, -5],
        ],
        '#987895',
      )
      path(
        [
          [-9, -4],
          [-3, 1],
        ],
        rose,
        3,
      )
      path(
        [
          [9, -4],
          [3, 1],
        ],
        rose,
        3,
      )
      rect(-5, 8, 10, 2, rose)
    })
  }
  function runner(x, y, s, t, air = false) {
    icon(x, y, s, air ? -0.17 : 0.08 * sin(t * 6), () => {
      const swing = air ? 8 : 7 * sin(t * 14)
      path(
        [
          [-3, -25],
          [-24, -24],
          [-42, -33 + 3 * sin(12 * t)],
        ],
        rose,
        6,
      )
      for (const d of [-1, 1]) {
        path(
          [
            [d * 5, -17],
            [d * (6 + swing), -3],
          ],
          ink,
          9,
        )
        rect(d * (6 + swing) - 5, -7, 15, 8, paper, 3)
      }
      rect(-14, -39, 28, 25, accent, 9)
      rect(-20, -68, 45, 39, paper, 14)
      rect(-11, -61, 37, 23, ink, 9)
      rect(0, -55, 4, 10, accent, 2)
      rect(13, -55, 4, 10, accent, 2)
      dot(-15, -48, 7, rose)
      path(
        [
          [-3, -29],
          [8, -24],
        ],
        gold,
        5,
      )
    })
  }
  function planet(x, y, r, t) {
    halo(x, y, r * 1.8, sky2)
    dot(x, y, r, '#a672aa')
    dot(x - 3, y - 4, r * 0.91, accent)
    g.save()
    g.beginPath()
    g.arc(x - 3, y - 4, r * 0.91, 0, tau)
    g.clip()
    for (let i = 0; i < 5; i++)
      ellipse(
        x + sin(t * 0.4 + i) * r * 0.45,
        y + r * (i * 0.32 - 0.66),
        r * (0.2 + i * 0.09),
        r * 0.05,
        paper + '55',
      )
    g.restore()
    icon(x, y, 1, -0.35, () => {
      g.beginPath()
      g.ellipse(0, 0, r * 1.52, r * 0.28, 0, 0, Math.PI)
      g.strokeStyle = gold
      g.lineWidth = 5
      g.stroke()
    })
  }
  function flower(x, y, r, bloom) {
    if (!bloom) {
      ellipse(x, y + r * 0.32, r * 0.56, r * 0.24, ink)
      path(
        [
          [x, y + r * 0.25],
          [x, y - r * 0.48],
        ],
        accent,
        3,
      )
      ellipse(x - r * 0.18, y - r * 0.17, r * 0.22, r * 0.14, accent)
      return
    }
    for (let i = 0; i < 6; i++)
      dot(x + r * 0.56 * cos((i * tau) / 6), y + r * 0.56 * sin((i * tau) / 6), r * 0.36, paper)
    dot(x, y, r * 0.38, gold)
    dot(x - r * 0.08, y - r * 0.09, r * 0.08, paper)
  }
  function token(x, y, index) {
    const r = 20
    if (index === 0) star(x, y, r)
    if (index === 1) flower(x, y, r, true)
    if (index === 2) {
      dot(x, y, r, rose)
      dot(x + 7, y - 6, r * 0.78, ink)
    }
    if (index === 3) {
      rect(x - r, y - r, r * 2, r * 2, accent, 12)
      dot(x, y, 7, ink)
    }
    if (index === 4) {
      path(
        [
          [x, y - r],
          [x + r, y + r * 0.65],
          [x - r, y + r * 0.65],
        ],
        gold,
      )
      dot(x, y + 4, 4, paper)
    }
    if (index === 5) {
      arc(x, y, 16, 0, tau, paper, 6)
      dot(x, y, 5, rose)
    }
    if (index === 6) {
      path(
        [
          [x, y - r],
          [x + r, y],
          [x, y + r],
          [x - r, y],
        ],
        '#caa7ff',
      )
      spark(x, y, 9)
    }
    if (index === 7) {
      dot(x - 8, y - 7, 11, rose)
      dot(x + 8, y - 7, 11, rose)
      path(
        [
          [x - 18, y - 3],
          [x + 18, y - 3],
          [x, y + 17],
        ],
        rose,
      )
    }
  }
  function cells(intro = false) {
    for (let i = 0; i < grid * grid; i++) {
      const x = 40 + tile * ((i % grid) + 0.5),
        y = top + tile * (floor(i / grid) + 0.5)
      const face = type === 'pairs' && (board[i].open || (intro && i % 3 === 0))
      const connected = type === 'pipes' && lit.has(i)
      const on = type === 'garden' ? board[i] : type === 'tap' ? i === selected : connected
      const active = hint === i ? gold : cursor === i && !intro ? paper : null
      if (active) rect(x - tile / 2 + 2, y - tile / 2 + 2, tile - 4, tile - 4, active, 16)
      rect(x - tile / 2 + 5, y - tile / 2 + 5, tile - 10, tile - 10, on ? accent + '4d' : ink + 'bc', 13)
      if (type === 'garden') flower(x, y, tile * 0.32, on)
      if (type === 'pairs') {
        if (face) token(x, y, board[i].id)
        else {
          arc(x, y, 14, 0, tau, accent + 'bb', 2)
          spark(x, y, 9, accent)
        }
      }
      if (type === 'tap') {
        text(i + 1, x - tile * 0.29, y - tile * 0.3, 15, paper + 'b8')
        if (on) {
          halo(x, y, 43, gold)
          star(x, y, 33, gold, 0.2 * sin(elapsed * 5))
          arc(x, y, 42, -PI / 2, -PI / 2 + tau * max(0, spawn / 1.4), paper, 3)
        } else dot(x, y, 4, sky2)
      }
      if (type === 'pipes') {
        for (let d = 0; d < 4; d++)
          if (board[i] & (1 << d)) {
            const [dx, dy] = dirs[d]
            path(
              [
                [x, y],
                [x + tile * 0.49 * dx, y + tile * 0.49 * dy],
              ],
              connected ? gold : sky2,
              10,
            )
          }
        dot(x, y, 9, connected ? paper : accent)
      }
    }
    if (type === 'pipes') {
      path(
        [
          [24, top + tile / 2],
          [40, top + tile / 2],
        ],
        gold,
        8,
      )
      star(395, top + 340 - tile / 2, 12)
    }
  }
  function drawMaze() {
    const r = 38,
      x0 = 39,
      y0 = 99
    rect(x0 - 3, y0 - 3, 348, 348, ink + 'cc', 13)
    maze.forEach((row, y) =>
      row.forEach((v, x) => {
        const u = x0 + x * r,
          b = y0 + y * r
        if (v === 1) {
          rect(u + 1, b + 1, 36, 36, sky2, 6)
          rect(u + 3, b + 3, 32, 5, accent + '54', 3)
        }
        if (stars.has(y * 9 + x)) star(u + 19, b + 19, 12)
      }),
    )
    rect(x0 + 7 * r + 4, y0 + 7 * r + 4, 30, 30, gold, 7)
    rect(x0 + 7 * r + 9, y0 + 7 * r + 9, 20, 20, ink, 4)
    const x = x0 + player.x * r + 19,
      y = y0 + player.y * r + 19
    dot(x, y, 14, accent)
    rect(x - 11, y - 7, 22, 13, ink, 6)
    dot(x - 4, y, 2, paper)
    dot(x + 4, y, 2, paper)
  }
  function draw() {
    const t = reduced.matches ? 0 : clock
    if (!flight) world(t)
    const intro = state === 'ready'
    if (type === 'catch') {
      if (intro) {
        boat(211, 380 + 4 * sin(2 * t), 1.61, t)
        for (const [x, y, r] of [
          [124, 219, 22],
          [198, 193, 13],
          [233, 230, 18],
          [356, 324, 14],
        ]) {
          halo(x, y, r * 2.2, gold)
          star(x, y + 4 * sin(t * 2 + y), r, gold, 0.18 * sin(t * 2))
        }
      } else {
        for (const target of targets) {
          if (target.bad) rock(target.x, target.y, 1)
          else {
            halo(target.x, target.y, 33, gold)
            star(target.x, target.y, 20, gold, 0.16 * sin(t * 4))
          }
        }
        boat(hero.x, 508 + 2 * sin(t * 2), 1, t)
      }
    }
    if (type === 'jump') {
      const y = intro ? 399 : 490
      rect(0, y, 420, 17, '#263548')
      rect(0, y, 420, 6, accent)
      for (let i = 0; i < 16; i++) rect(mod(i * 32 - elapsed * speed * 165, 512), y + 7, 15, 3, sky2)
      runner(intro ? 176 : 89, y - hero.y, intro ? 1.82 : 0.93, t, hero.y > 0)
      for (const { x } of intro ? [{ x: 303 }] : targets) {
        rect(x - 18, y - 42, 36, 42, ink, 5)
        rect(x - 14, y - 38, 28, 34, rose, 4)
        path(
          [
            [x - 9, y - 32],
            [x + 9, y - 11],
          ],
          gold,
          4,
        )
        path(
          [
            [x + 9, y - 32],
            [x - 9, y - 11],
          ],
          gold,
          4,
        )
      }
      if (intro) {
        halo(218, 219, 46, gold)
        star(218, 219, 27)
      }
    }
    if (type === 'orbit') {
      planet(210, 301, 73, t)
      arc(210, 301, 137, 0, tau, ink + '99', 13)
      arc(210, 301, 137, ring - 0.43, ring + 0.43, gold, 14)
      const a = intro ? t * 0.65 : angle
      dot(210 + 137 * cos(a), 301 + 137 * sin(a), 14, paper)
      dot(210 + 137 * cos(a), 301 + 137 * sin(a), 7, sky)
    }
    if (grid || type === 'maze') {
      g.save()
      if (intro) {
        g.translate(210, 310)
        g.scale(0.81, 0.81)
        g.translate(-210, -285)
      }
      if (type === 'maze') drawMaze()
      else cells(intro)
      g.restore()
    }
    if (extra) {
      g.save()
      if (intro && type !== 'channel') {
        g.translate(210, 311)
        g.scale(0.82, 0.82)
        g.translate(-210, -288)
      }
      extra.draw(t, intro, state === 'play')
      g.restore()
    }
    for (const d of dust) {
      g.globalAlpha = max(0, d.life / 0.48)
      dot(d.x, d.y, 3, d.color)
    }
    g.globalAlpha = 1
    if (flash > 0 && !reduced.matches) rect(0, 0, W, H, '#ff71752e')
    if (tipLeft > 0 && state === 'play')
      text(tip, 210, flight ? 143 : ['maze', 'warehouse'].includes(type) ? 489 : 548, 18, paper)
    if (state === 'paused' || state === 'won' || state === 'lost') {
      rect(0, 0, W, H, ink + '72')
      if (state === 'won') {
        halo(210, 290, 156, gold)
        star(210, 290, 87)
        spark(274, 204, 17)
      }
    }
  }

  function feedback(x, y, positive) {
    if (!positive) flash = 0.16
    if (reduced.matches) return
    for (let i = 0; i < 14; i++) {
      const a = (tau * i) / 14
      dust.push({
        x,
        y,
        vx: cos(a) * (50 + i * 6),
        vy: sin(a) * 104 - 40,
        life: 0.48,
        color: positive ? (i % 2 ? gold : paper) : rose,
      })
    }
  }
  function say(s) {
    tip = s
    tipLeft = 0.92
  }
  function status() {
    if (headless) return
    function show(id, value) {
      const node = $(id)
      if (node.textContent !== value) node.textContent = value
    }
    show('#score', '★ ' + score + ' / ' + goal)
    show('#hearts', action ? '♥'.repeat(life) : '')
    show('#time', Math.ceil(time) + ' s')
    if (type === 'pairs') {
      const icons = ['星星', '花朵', '月牙', '方块', '山峰', '圆环', '宝石', '爱心']
      const face = board[cursor].open ? icons[board[cursor].id] : '未翻开'
      const label = '第 ' + (cursor + 1) + ' 张卡片，' + face
      if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label)
    }
  }
  function change(next) {
    state = next
    if (headless) return
    screen.dataset.state = next
    const play = next === 'play'
    $('#title').hidden = play
    $('#start').hidden = play
    $('header').hidden = !play
    $('footer').hidden = !play
    $('#moves').hidden = !play || !['maze', 'warehouse'].includes(type)
    $('#cta').hidden = !spec.cta || !['won', 'lost'].includes(next)
    if (next === 'won' || next === 'lost') {
      if (window.parent !== window)
        window.parent.postMessage(
          { event: 'arcade-finish', mode: type, score, seconds: elapsed, won: next === 'won' },
          '*',
        )
    }
    $('#hint').hidden = !['garden', 'pipes'].includes(type)
    $('#stamp').textContent = next === 'ready' ? mode.name : spec.title
    $('h1').textContent =
      next === 'ready'
        ? spec.title
        : next === 'won'
          ? '挑战成功'
          : next === 'paused'
            ? '休息一下'
            : '再试一次'
    $('#prompt').textContent =
      next === 'ready' || next === 'paused'
        ? mode.hint
        : (next === 'won'
            ? '用时 ' + elapsed.toFixed(1) + ' 秒'
            : time <= 0
              ? '时间到了'
              : reason || '机会用完了') +
          ' · ' +
          score +
          ' / ' +
          goal
    $('#play').textContent = next === 'ready' ? '开始游戏' : next === 'paused' ? '继续游戏' : '再玩一次'
    $('#how').textContent = mode.keys
    keys.clear()
    hero.target = null
    if (play) canvas.focus({ preventScroll: true })
    status()
    draw()
    cancelAnimationFrame(raf)
    last = performance.now()
    if (play || (next === 'ready' && !reduced.matches)) raf = requestAnimationFrame(loop)
  }
  function point(x, y) {
    feedback(x, y, true)
    score++
    streak++
    say(
      streak > 2
        ? '连续命中 × ' + streak
        : type === 'jump'
          ? '越过障碍！'
          : type === 'pairs'
            ? '配对成功！'
            : '收到了！',
    )
    events()
    if (score >= goal) change('won')
    status()
  }
  function setScore(value) {
    score = value
    events()
    if (state === 'play' && score >= goal) change('won')
    status()
  }
  function miss(x, y) {
    feedback(x, y, false)
    streak = 0
    life--
    misses++
    say('失去一颗心')
    events()
    if (life === 0) change('lost')
    status()
  }
  function buildMaze() {
    if (spec.board) {
      maze = spec.board.map((row) => [...row].map((v) => Number(v === '#')))
      player = { x: 1, y: 1 }
      stars = new Set([...spec.board.join('')].flatMap((v, i) => (v === '*' ? [i] : [])))
      return
    }
    maze = Array.from({ length: 9 }, () => Array(9).fill(1))
    function visit(x, y) {
      maze[y][x] = 0
      for (const [dx, dy] of shuffle(dirs.slice())) {
        const a = x + 2 * dx,
          b = y + 2 * dy
        if (a < 1 || b < 1 || a > 7 || b > 7 || !maze[b][a]) continue
        maze[y + dy][x + dx] = 0
        visit(a, b)
      }
    }
    visit(1, 1)
    player = { x: 1, y: 1 }
    stars = new Set(
      shuffle(
        maze
          .flat()
          .map((v, i) => (!v && i !== 10 && i !== 70 ? i : null))
          .filter((i) => i !== null),
      ).slice(0, 3),
    )
  }
  function move(d) {
    const x = player.x + dirs[d][0],
      y = player.y + dirs[d][1],
      index = y * 9 + x
    if (maze[y][x]) return
    player = { x, y }
    if (stars.delete(index)) point(58 + x * 38, 118 + y * 38)
    if (index === 70) {
      if (stars.size === 0) point(324, 384)
      else say('还有 ' + stars.size + ' 颗星')
    }
  }
  function flowerPress(i) {
    const x = i % 4,
      y = floor(i / 4)
    for (const [dx, dy] of [[0, 0], ...dirs]) {
      if (x + dx < 0 || x + dx >= 4 || y + dy < 0 || y + dy >= 4) continue
      const k = (y + dy) * 4 + x + dx
      board[k] = !board[k]
    }
    solution[i] = !solution[i]
    score = board.filter(Boolean).length
  }
  const rotate = (v) => ((v << 1) & 15) | (v >> 3)
  function pipes() {
    board = Array.from({ length: 25 }, () => [3, 5, 6, 9, 10, 12][pick(6)])
    solution = Array(25).fill(0)
    let x = 0,
      y = 0,
      from = 8
    while (true) {
      const i = y * 5 + x
      const right = course ? i === 24 || course[x + y] === 'R' : y === 4 || (x < 4 && pick(2) === 1)
      solution[i] = from | (right ? 2 : 4)
      board[i] = solution[i]
      for (let j = pick(4); j > 0; j--) board[i] = rotate(board[i])
      if (i === 24) break
      if (right) {
        x++
        from = 8
      } else {
        y++
        from = 1
      }
    }
    // Always start with a disconnected inlet.
    while (board[0] & 8) board[0] = rotate(board[0])
    connect()
  }
  function connect() {
    lit = new Set()
    score = 0
    if (!(board[0] & 8)) return
    lit.add(0)
    for (const i of lit) {
      const x = i % 5,
        y = floor(i / 5)
      score = max(score, 1 + x + y)
      for (let d = 0; d < 4; d++) {
        const a = x + dirs[d][0],
          b = y + dirs[d][1]
        if (a < 0 || a >= 5 || b < 0 || b >= 5) continue
        const j = a + 5 * b
        if (board[i] & (1 << d) && board[j] & (1 << mod(d + 2, 4))) lit.add(j)
      }
    }
    if (lit.has(24) && board[24] & 2) score = 10
  }
  function setup() {
    seed = spec.seed
    triggered = new Set()
    bonus = misses = 0
    reason = ''
    dust = []
    targets = []
    keys.clear()
    score = 0
    time = spec.seconds
    life = spec.lives
    goal = spec.goal
    elapsed = 0
    tick = 0
    streak = 0
    tipLeft = 0
    flash = 0
    hero = { x: 210, y: 0, vy: 0, target: null }
    cursor = 0
    hint = -1
    pending = null
    selected = -1
    angle = -PI / 2
    ring = 0.15
    highlight = false
    spawn = 0.08
    if (type === 'tap') {
      selected = course?.[0] ?? 4
      spawn = 1.4
    }
    if (type === 'garden') {
      board = Array(16).fill(true)
      solution = Array(16).fill(false)
      for (const i of course || shuffle(Array.from({ length: 16 }, (_, i) => i)).slice(0, 6)) flowerPress(i)
      if (score === goal) flowerPress(5)
    }
    if (type === 'pairs')
      board = course
        ? course.map((id) => ({ id, open: false }))
        : shuffle(Array.from({ length: 16 }, (_, i) => ({ id: i % 8, open: false })))
    if (type === 'pipes') pipes()
    if (type === 'maze') buildMaze()
    extra = createGameplay({
      type,
      spec,
      flight,
      context: g,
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
      score: () => score,
      setScore,
      say,
      feedback,
      fail: (message) => {
        reason = message
        change('lost')
      },
      keys,
      describe,
    })
  }
  function nextTap() {
    selected = course ? course[++tick % course.length] : (selected + 1 + pick(8)) % 9
    spawn = 1.4
  }
  function interact(index) {
    if (state !== 'play') return
    hint = -1
    if (type === 'jump') {
      if (hero.y === 0) hero.vy = 450
    } else if (type === 'orbit') {
      const x = 210 + 137 * cos(angle),
        y = 301 + 137 * sin(angle)
      if (distance(angle, ring) <= 0.43) point(x, y)
      else miss(x, y)
      ring = angle + (course ? course[tick++ % course.length] : 1.3 + rand() * 2.7)
      highlight = false
    } else if (grid && Number.isInteger(index) && index >= 0 && index < grid * grid) {
      cursor = index
      const x = 40 + tile * ((index % grid) + 0.5),
        y = top + tile * (floor(index / grid) + 0.5)
      if (type === 'tap') {
        if (index === selected) point(x, y)
        else miss(x, y)
        nextTap()
      }
      if (type === 'garden') {
        flowerPress(index)
        feedback(x, y, true)
        if (score === goal) change('won')
      }
      if (type === 'pipes') {
        board[index] = rotate(board[index])
        connect()
        if (score === goal) change('won')
      }
      if (type === 'pairs' && !pending && !board[index].open) {
        board[index].open = true
        if (selected < 0) selected = index
        else if (board[selected].id === board[index].id) {
          point(x, y)
          selected = -1
        } else {
          pending = { delay: 0.65, left: selected, right: index }
          selected = -1
        }
      }
    }
    status()
  }
  function update(dt) {
    elapsed += dt
    time = max(0, spec.seconds + bonus - elapsed)
    events()
    if (time <= 0) {
      change('lost')
      return
    }
    flash = max(0, flash - dt)
    tipLeft = max(0, tipLeft - dt)
    dust = dust.filter((p) => {
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.vy += 270 * dt
      p.life -= dt
      return p.life > 0
    })
    const s = dt * speed
    extra?.update?.(s)
    if (type === 'catch') {
      const d = Number(keys.has(1)) - Number(keys.has(3))
      if (d) hero.target = null
      if (hero.target !== null) hero.x += clamp(hero.target - hero.x, -610 * dt, 610 * dt)
      else hero.x += d * 356 * dt
      hero.x = clamp(hero.x, 38, 382)
      spawn -= s
      if (spawn <= 0) {
        const entry = course?.[tick % course.length]
        const x = entry
          ? Math.abs(entry)
          : tick === 0 || tick % 5 === 2
            ? 210
            : tick === 1
              ? 106
              : 58 + rand() * 304
        targets.push({ x, y: 53, bad: course ? entry < 0 : tick % 5 === 2, done: false })
        tick++
        spawn += 1.07
      }
      for (const obj of targets) {
        obj.y += 236 * s
        if (obj.done) continue
        const hit = abs(obj.x - hero.x) < 58 && obj.y >= 465 && obj.y < 520
        if (hit || obj.y >= 520) {
          obj.done = true
          if ((obj.bad && hit) || (!obj.bad && !hit)) miss(obj.x, obj.y)
          else if (!obj.bad) point(obj.x, obj.y)
          if (state !== 'play') return
        }
      }
      targets = targets.filter((obj) => !obj.done)
    }
    if (type === 'jump') {
      hero.vy -= 1250 * s
      hero.y = max(0, hero.y + hero.vy * s)
      if (hero.y === 0) hero.vy = 0
      spawn -= s
      if (spawn <= 0) {
        targets.push({ x: 445, done: false })
        spawn += course ? course[tick++ % course.length] : 1.3 + rand() * 0.19
      }
      for (const crate of targets) {
        crate.x -= 225 * s
        if (!crate.done && abs(crate.x - 89) < 31 && hero.y < 40) {
          crate.done = true
          miss(88, 451)
        }
        if (!crate.done && crate.x < 58) {
          crate.done = true
          point(88, 410)
        }
        if (state !== 'play') return
      }
      targets = targets.filter((c) => c.x > -25)
    }
    if (type === 'tap') {
      spawn -= s
      if (spawn <= 0) {
        miss(40 + tile * ((selected % 3) + 0.5), top + tile * (floor(selected / 3) + 0.5))
        nextTap()
      }
    }
    if (type === 'orbit') {
      angle += s * 2.48
      const inside = distance(angle, ring) <= 0.43
      if (highlight && !inside) {
        miss(210 + 137 * cos(angle), 301 + 137 * sin(angle))
        ring = angle + (course ? course[tick++ % course.length] : 1.3 + rand() * 2.7)
      }
      highlight = inside
    }
    if (pending) {
      pending.delay -= dt
      if (pending.delay <= 0) {
        board[pending.left].open = false
        board[pending.right].open = false
        pending = null
      }
    }
    status()
  }
  function loop(now) {
    const dt = clamp((now - last) / 1000, 0, 0.08)
    last = now
    clock += dt
    if (state === 'play') update(dt)
    draw()
    if (state === 'play' || (state === 'ready' && !reduced.matches)) raf = requestAnimationFrame(loop)
  }
  function start() {
    if (state !== 'paused') setup()
    change('play')
  }
  // Fixed-step simulations share the scoring, collision, puzzle and timer code.
  if (headless) {
    start()
    return {
      step(dt) {
        if (state === 'play') update(dt)
        return state
      },
      input(key, y) {
        if (state !== 'play') return
        if (typeof key === 'number') {
          tap(key, y)
          return
        }
        if (extra) {
          extra.key(key === 'Space' ? ' ' : key)
          return
        }
        const d = arrows.indexOf(key)
        if (type === 'maze' && d >= 0) move(d)
        if (grid && d >= 0) {
          const x = clamp((cursor % grid) + dirs[d][0], 0, grid - 1),
            y = clamp(floor(cursor / grid) + dirs[d][1], 0, grid - 1)
          cursor = y * grid + x
        }
        if (key === 'Hint' && solution) {
          cursor =
            type === 'garden'
              ? solution.findIndex(Boolean)
              : solution.findIndex((value, i) => value && board[i] !== value)
          return
        }
        if (type === 'tap' && /^[1-9]$/.test(key)) interact(Number(key) - 1)
        if (key === 'Space') interact(cursor)
      },
      result: () => ({ state, score, goal, hearts: life, elapsed: +elapsed.toFixed(2), bonus, misses }),
    }
  }
  $('#play').addEventListener('click', start)
  $('#pause').addEventListener('click', () => change('paused'))
  $('#reset').addEventListener('click', () => {
    setup()
    change('play')
  })
  $('#hint').addEventListener('click', () => {
    hint =
      type === 'garden'
        ? solution.findIndex(Boolean)
        : solution.findIndex((value, i) => value && board[i] !== value)
    cursor = hint
    say('试试金色的格子')
    canvas.focus({ preventScroll: true })
  })
  $('#moves').addEventListener('click', (e) => {
    if (e.target.dataset.step !== undefined && state === 'play') {
      const d = Number(e.target.dataset.step)
      if (extra) extra.key(arrows[d])
      else move(d)
    }
  })
  function coords(e) {
    const r = canvas.getBoundingClientRect()
    return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height]
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (state !== 'play') return
    canvas.focus({ preventScroll: true })
    const [x, y] = coords(e)
    tap(x, y)
    if (type === 'catch' || extra?.move) canvas.setPointerCapture(e.pointerId)
  })
  function tap(x, y) {
    if (extra) {
      extra.tap(x, y)
      return
    }
    if (type === 'catch') {
      hero.target = x
    } else if (grid) {
      if (x >= 40 && x < 380 && y >= top && y < top + 340)
        interact(floor((y - top) / tile) * grid + floor((x - 40) / tile))
    } else if (type === 'maze') {
      const dx = floor((x - 39) / 38) - player.x,
        dy = floor((y - 99) / 38) - player.y
      if (abs(dx) + abs(dy) === 1) move(dirs.findIndex(([a, b]) => a === dx && b === dy))
    } else interact()
  }
  canvas.addEventListener('pointermove', (e) => {
    if (state === 'play' && extra?.move && canvas.hasPointerCapture(e.pointerId)) extra.move(...coords(e))
    if (state === 'play' && type === 'catch' && canvas.hasPointerCapture(e.pointerId))
      hero.target = coords(e)[0]
  })
  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    if (e.repeat && (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault()
      return
    }
    if (e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return
    if (e.key === 'Escape' && (state === 'play' || state === 'paused')) {
      e.preventDefault()
      change(state === 'play' ? 'paused' : 'play')
      return
    }
    if (state !== 'play') {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        start()
      }
      return
    }
    const d = arrows.indexOf(e.key)
    if (extra) {
      if (d >= 0) {
        e.preventDefault()
        keys.add(d)
      }
      if (e.key === ' ' || e.key === 'Enter') e.preventDefault()
      if (!e.repeat) extra.key(e.key)
      return
    }
    if (d >= 0) {
      e.preventDefault()
      keys.add(d)
      if (type === 'maze') move(d)
      else if (grid) {
        const x = clamp((cursor % grid) + dirs[d][0], 0, grid - 1),
          y = clamp(floor(cursor / grid) + dirs[d][1], 0, grid - 1)
        cursor = y * grid + x
      }
    }
    if (type === 'tap' && !e.repeat && /^[1-9]$/.test(e.key)) interact(Number(e.key) - 1)
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      interact(cursor)
    }
  })
  document.addEventListener('keyup', (e) => keys.delete(arrows.indexOf(e.key)))
  window.addEventListener('blur', () => keys.clear())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'play') change('paused')
  })
  reduced.addEventListener('change', () => {
    if (state === 'ready') change('ready')
  })
  setup()
  if (picture) {
    picture.onload = draw
    picture.src = spec.image
  }
  change('ready')
}
