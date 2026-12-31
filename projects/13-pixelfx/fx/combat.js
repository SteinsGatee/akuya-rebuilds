import { TAU, sin, cos, abs, floor, cycle, wave, peak, loop, ease, max, min, clamp } from '../raster.js'

function slash(g, x, y, a, r, s, color = 4) {
  loop(19, (i, p) => {
    const b = a + p * s
    g.ray(x, y, b, r - 6 * peak(p), r, i < 5 ? 2 : color)
    g.dot(x + r * cos(b), y + r * sin(b), 5)
  })
}
function staff(g, x, y, a, h) {
  g.ray(x, y, a, -3, h, 1, 5)
  g.ray(x, y, a, 1, h, 3, 3)
  g.ray(x, y, a, 1, h, 5)
}
function ringSpell(g, x, y, n, r, a, c = 4) {
  const pts = []
  loop(n, (i, p) => {
    const b = a + p * TAU
    pts.push([x + cos(b) * r, y + sin(b) * r])
  })
  g.path([...pts, pts[0]], c)
  pts.forEach(([u, v]) => g.disk(u, v, 1, 5))
}

export function combat(group) {
  group('冲击', '熔岩', [
    [
      'boom',
      '爆破',
      (g, t) => {
        g.star(24, 24, 21 * peak(t), 11, t, 2, 0.61)
        g.star(24, 24, 17 * peak(t), 8, -t, 4)
        g.disk(24, 24, 10 * (1 - t), 5)
        g.burst(24, 24, t, 22, 25, 5, 5)
      },
    ],
    [
      'puff',
      '烟团',
      (g, t) => {
        loop(10, (i, p) => {
          const a = TAU * p,
            r = ease(t) * 17
          g.disk(24 + r * cos(a), 29 - t * 8 + r * sin(a), 3 + 4 * peak(t), 1 + (i % 3))
        })
        g.disk(24, 26 - 7 * t, 12 * (1 - t), 4)
      },
      '铂金',
    ],
    [
      'shock',
      '冲击波',
      (g, t) => {
        const r = 22 * ease(t)
        g.ring(24, 24, r, r, 3, 1 + floor((1 - t) * 4))
        g.ring(24, 24, r * 0.78, r * 0.78, 5)
        g.burst(24, 24, t, 8, 17, 4)
      },
      '海盐',
    ],
    [
      'pow',
      '重击',
      (g, t) => {
        g.star(24, 24, 5 + 16 * peak(t), 8, 0, 1, 0.36)
        g.star(24, 24, 3 + 15 * peak(t), 8, 0.1, 4, 0.39)
        g.line(24, 13, 24, 25, 1, 4)
        g.disk(24, 31, 2, 1)
      },
      '柠檬',
    ],
    [
      'dust',
      '脚底尘',
      (g, t) => {
        for (const d of [-1, 1])
          loop(7, (i) => {
            const x = 24 + d * ease(t) * (7 + 12 * g.random(i)),
              y = 36 - peak(t) * (2 + 13 * g.random(i + 8))
            g.disk(x, y, 4 - 3 * t, 1 + (i % 3))
          })
        g.line(4, 40, 44, 40, 3)
      },
      '铂金',
    ],
    [
      'meteor',
      '坠地',
      (g, t) => {
        const h = clamp(t * 2),
          u = clamp(t * 2 - 1)
        g.line(40, -5, 24, 36 * h, 2, 8)
        g.line(40, -5, 24, 36 * h, 4, 4)
        g.disk(24, 36 * h, 6 - 4 * u, 5)
        if (u > 0) {
          g.ring(24, 39, 22 * u, 6 * u, 4, 2)
          g.burst(24, 35, u, 20, 23, 3, 6)
        }
      },
    ],
    [
      'stone',
      '飞石',
      (g, t) => {
        loop(12, (i) => {
          const a = 3.4 + 2.7 * g.random(i),
            r = t * 37
          const x = 24 + r * cos(a),
            y = 38 + r * sin(a) + 19 * t * t
          g.star(x, y, 1 + 3 * g.random(28 + i), 5, a + TAU * t, 1 + (i % 3), 0.74)
          g.dot(x, y - 1, 4)
        })
      },
      '铂金',
    ],
    [
      'confetti',
      '彩纸炮',
      (g, t) => {
        loop(26, (i) => {
          const x = 24 + 44 * (g.random(i) - 0.5) * t,
            y = 45 - 29 * t - (16 + 12 * g.random(i + 7)) * peak(t) + 19 * t * t
          g.line(x, y, x + 2 * cos(TAU * t * 2 + i), y + 3 * sin(TAU * t * 2 + i), 2 + (i % 5), 2)
        })
      },
      '樱桃',
    ],
    [
      'wheelburst',
      '礼花',
      (g, t) => {
        loop(23, (i, p) => {
          const a = p * TAU,
            d = 20 * ease(t)
          g.ray(24, 20 + 9 * t * t, a, d * (0.55 + t * 0.4), d, i % 2 ? 3 : 5)
          if (i % 3 === 0) g.spark(24 + d * cos(a), 20 + d * sin(a) + 9 * t * t, 2 * peak(t), 6)
        })
      },
      '樱桃',
    ],
    [
      'stomp',
      '碎地',
      (g, t) => {
        g.rect(5, 37, 38, 5, 2)
        for (const s of [-1, 1]) {
          const x = 24 + 16 * ease(t) * s
          g.poly(
            [
              [24, 37],
              [x, 37],
              [x, 37 - 12 * peak(t)],
            ],
            3,
          )
          g.line(24, 37, x, 37 - 12 * peak(t), 4)
        }
        g.star(24, 35, 9 * (1 - t), 7, 0, 5)
      },
      '柠檬',
    ],
    [
      'implosion',
      '向心塌缩',
      (g, t) => {
        loop(13, (i, p) => g.ray(24, 24, p * TAU, 21 * (1 - t), 25 - 23 * t, 2 + (i % 4), 2))
        g.disk(24, 24, 8 * t, 5)
      },
      '极光',
    ],
    [
      'sparkhit',
      '擦碰火花',
      (g, t) => {
        loop(19, (i) => {
          const a = -1.3 + 1.6 * g.random(i),
            r = (12 + 27 * g.random(i + 35)) * ease(t)
          g.ray(7, 32 + 10 * t * t, a, r * (0.4 + 0.6 * t), r, (i % 3) + 3)
        })
        g.spark(7, 32, 7 * (1 - t))
      },
    ],
    [
      'shatter',
      '玻璃碎片',
      (g, t) => {
        loop(9, (i, p) => {
          const a = p * TAU,
            x = 24 + 21 * t * cos(a),
            y = 21 + 21 * t * sin(a) + 13 * t * t
          g.poly(
            [
              [x, y],
              [x + 6 * cos(a), y + 8 * sin(a)],
              [x - 4 * sin(a + t * TAU), y + 5 * cos(a)],
            ],
            2 + (i % 4),
          )
        })
      },
      '海盐',
    ],
    [
      'clap',
      '两侧碰撞',
      (g, t) => {
        const u = clamp(2 * t),
          v = clamp(t * 2 - 1)
        g.line(0, 22, 22 * u, 22, 3, 4)
        g.line(48, 26, 48 - 22 * u, 26, 6, 4)
        if (v > 0) g.star(24, 24, peak(v) * 21, 6, 0, 5, 0.25)
      },
    ],
    [
      'sink',
      '泥浆泡',
      (g, t) => {
        g.oval(24, 35, 20, 6, 1)
        g.oval(24, 34, 17, 4, 2)
        loop(6, (i) => {
          const p = cycle(t + g.random(i))
          g.arc(9 + 6 * i, 33, 5 * p, 9 * p, Math.PI, TAU, 4)
          g.dot(10 + 6 * i, 33 - 6 * p, 5)
        })
      },
      '林间',
    ],
    [
      'crater',
      '环形坑',
      (g, t) => {
        g.oval(24, 29, 20 * ease(t), 9 * ease(t), 1)
        g.ring(24, 29, 21 * ease(t), 10 * ease(t), 3, 2)
        loop(14, (i, p) => g.ray(24, 29, p * TAU, 5 * t, 13 * t, 2))
        g.burst(24, 23, t, 15, 20, 4, 10)
      },
    ],
  ])

  group('兵器', '铂金', [
    ['arc-blade', '弧斩', (g, t) => slash(g, 22, 25, -3 + 3.3 * ease(t), 19, 2.1)],
    [
      'cross-blade',
      '交叉斩',
      (g, t) => {
        const h = 40 * ease(t)
        g.line(4, 4, 4 + h, 4 + h, 2, 4)
        g.line(4, 4, 4 + h, 4 + h, 5)
        g.line(44, 4, 44 - h, 4 + h, 3, 3)
        g.line(44, 4, 44 - h, 4 + h, 5)
        g.spark(24, 24, 8 * peak(t))
      },
      '樱桃',
    ],
    [
      'claw',
      '爪痕',
      (g, t) => {
        loop(3, (i) => {
          const x = 9 + 8 * i,
            y = 6 + i * 3
          g.poly(
            [
              [x, y],
              [x + 11 * ease(t), y + 32 * ease(t)],
              [x + 2, y + 6],
            ],
            2 + i,
          )
          g.line(x, y, x + 8 * ease(t), y + 30 * ease(t), 5)
        })
      },
      '熔岩',
    ],
    [
      'axe',
      '飞斧',
      (g, t) => {
        const a = t * TAU,
          x = 8 + 32 * t,
          y = 27 - 10 * peak(t)
        staff(g, x, y, a, 10)
        g.arc(x, y, 12, 12, a - 0.7, a + 0.7, 4, 5)
        g.arc(x, y, 15, 15, a - 0.7, a + 0.7, 5)
      },
    ],
    [
      'bow',
      '拉弓',
      (g, t) => {
        const d = wave(t) * 13
        g.arc(19, 24, 13, 18, -1.5, 1.5, 3, 2)
        g.path(
          [
            [20, 6],
            [20 - d, 24],
            [20, 42],
          ],
          4,
        )
        g.line(20 - d, 24, 43 - d, 24, 5)
        g.diamond(42 - d, 24, 4, 3, 6)
      },
      '柠檬',
    ],
    [
      'arrow',
      '箭矢',
      (g, t) => {
        const x = 48 * t,
          y = 31 - 15 * peak(t)
        g.line(x - 14, y, x, y, 4)
        g.poly(
          [
            [x - 3, y - 3],
            [x + 4, y],
            [x - 3, y + 3],
          ],
          5,
        )
        g.line(x - 15, y - 2, x - 11, y, 6)
        g.line(x - 15, y + 2, x - 11, y, 6)
      },
    ],
    [
      'hammer',
      '重锤',
      (g, t) => {
        const y = 8 + 25 * ease(t)
        g.line(8, y - 6, 26, y, 2, 4)
        g.rect(21, y - 7, 14, 14, 3)
        g.rect(21, y + 3, 14, 3, 5)
        if (t > 0.5) g.burst(28, 38, 2 * t - 1, 15, 18, 5)
      },
    ],
    [
      'spear',
      '枪刺',
      (g, t) => {
        const x = 8 + 33 * wave(t)
        g.rect(0, 23, x, 3, 2)
        g.diamond(x, 24, 8, 4, 4)
        g.line(x - 4, 24, x + 6, 24, 5)
        g.poly(
          [
            [x - 6, 25],
            [x - 16, 33],
            [x - 9, 26],
          ],
          6,
        )
      },
    ],
    [
      'daggers',
      '旋刃',
      (g, t) => {
        loop(4, (i, p) => {
          const a = (t + p) * TAU,
            x = 24 + 14 * cos(a),
            y = 24 + 14 * sin(a)
          g.star(x, y, 7, 4, a * 2, 4, 0.34)
          g.disk(x, y, 2, 1)
        })
      },
      '极光',
    ],
    [
      'shield',
      '举盾',
      (g, t) => {
        const y = 9 - 6 * wave(t)
        g.poly(
          [
            [10, y + 4],
            [24, y],
            [38, y + 4],
            [35, y + 23],
            [24, y + 32],
            [13, y + 23],
          ],
          2,
        )
        g.poly(
          [
            [14, y + 6],
            [24, y + 3],
            [34, y + 6],
            [31, y + 21],
            [24, y + 28],
            [17, y + 21],
          ],
          4,
        )
        g.diamond(24, y + 14, 6, 10, 2)
        g.spark(24, y + 14, 3 + wave(t) * 3)
      },
      '海盐',
    ],
    [
      'flail',
      '流星锤',
      (g, t) => {
        const a = TAU * t
        g.line(21, 36, 24, 24, 3, 3)
        loop(5, (i) => g.ring(24 + i * 3 * cos(a), 24 + i * 3 * sin(a), 2, 2, 4))
        g.star(24 + 15 * cos(a), 24 + 15 * sin(a), 8, 8, a, 3, 0.72)
      },
    ],
    [
      'katana',
      '拔刀',
      (g, t) => {
        const d = wave(t) * 19
        g.line(5, 40, 21, 25, 2, 5)
        g.line(20 + d, 26 - d, 42, 4, 1, 4)
        g.line(20 + d, 26 - d, 20, 26, 5, 2)
        g.line(16 + d, 22 - d, 24 + d, 30 - d, 6, 2)
      },
    ],
    [
      'saw',
      '齿轮',
      (g, t) => {
        g.star(24, 24, 19, 12, t * TAU, 3, 0.77)
        g.ring(24, 24, 12, 12, 5, 2)
        g.disk(24, 24, 7, 1)
        g.disk(24, 24, 3, 0)
        g.dot(24 + 10 * cos(TAU * t), 24 + 10 * sin(TAU * t), 5)
      },
    ],
    [
      'boomerang',
      '回旋镖',
      (g, t) => {
        const a = t * TAU * 2,
          x = 8 + 31 * peak(t),
          y = 24 + 11 * sin(TAU * t)
        for (const d of [-1, 1]) {
          g.ray(x, y, a + d * 0.85, 0, 11, 2, 5)
          g.ray(x, y, a + d * 0.85, 0, 11, 4, 3)
        }
      },
      '柠檬',
    ],
    [
      'sickle',
      '镰月',
      (g, t) => {
        const a = TAU * t
        staff(g, 24, 24, a, 19)
        g.arc(24, 24, 18, 18, a - 1.8, a, 2, 5)
        slash(g, 24, 24, a - 1.8, 21, 1.8)
      },
      '极光',
    ],
    [
      'parry',
      '弹反',
      (g, t) => {
        staff(g, 9, 29, -0.75, 23)
        staff(g, 39, 28, -2.4, 22)
        g.burst(24, 15, t, 22, 20, 5, 8)
        g.spark(24, 15, 7 * (1 - t))
      },
      '柠檬',
    ],
  ])
  group('法术', '极光', [
    [
      'seal',
      '六芒结界',
      (g, t) => {
        ringSpell(g, 24, 24, 3, 17, t * TAU)
        ringSpell(g, 24, 24, 3, 17, t * TAU + Math.PI)
        g.ring(24, 24, 20, 20, 3)
        g.spark(24, 24, 3 + wave(t) * 3, 6)
      },
    ],
    [
      'gate',
      '传送门',
      (g, t) => {
        g.oval(24, 24, 12, 20, 1)
        loop(5, (i, p) => {
          const a = (t + p) * TAU
          g.arc(24, 24, 14, 20, a, a + 0.9, i % 2 ? 3 : 5, 3)
          g.ring(24, 24, 10 * cycle(p + t), 18 * cycle(p + t), 2)
        })
      },
    ],
    [
      'heal',
      '疗愈',
      (g, t) => {
        g.ring(24, 38, 17, 4, 3)
        loop(7, (i) => {
          const p = cycle(t + g.random(i)),
            x = 10 + 28 * g.random(i + 14),
            y = 38 - 34 * p
          g.rect(x - 1, y - 3, 3, 7, 4)
          g.rect(x - 3, y - 1, 7, 3, 4)
          g.dot(x, y, 5)
        })
      },
      '林间',
    ],
    [
      'barrier',
      '屏障',
      (g, t) => {
        g.arc(24, 34, 20, 24, Math.PI, TAU, 3, 3)
        g.ring(24, 34, 20, 5, 4)
        g.arc(24, 34, 20, 24, 3.15 + t * 2.3, 3.85 + t * 2.3, 5, 3)
      },
      '海盐',
    ],
    [
      'wand',
      '星杖',
      (g, t) => {
        const x = 30 + 6 * sin(t * TAU)
        g.line(10, 42, x, 15, 2, 4)
        g.line(9, 41, x - 1, 14, 4)
        g.star(x, 15, 10, 5, TAU * t, 4)
        g.star(x, 15, 5, 5, TAU * t, 5)
        g.spark(15, 10, 3 * wave(t), 6)
      },
      '柠檬',
    ],
    [
      'hex',
      '诅咒',
      (g, t) => {
        ringSpell(g, 24, 24, 6, 20, -t * TAU, 3)
        g.oval(24, 23, 10, 8, 4)
        g.rect(18, 26, 12, 8, 4)
        for (const x of [20, 28]) g.disk(x, 23, 3, 1)
        loop(3, (i) => g.rect(20 + 4 * i, 30, 1, 5, 1))
        g.bolt(13, 13, 34, 35, floor(t * 12), 6, 1, 2)
      },
    ],
    [
      'bubble-ward',
      '泡泡盾',
      (g, t) => {
        const r = 15 + 3 * wave(t)
        g.ring(24, 24, r, r, 3, 2)
        g.arc(24, 24, r - 3, r - 3, 3.7, 4.6, 5, 2)
        g.spark(24 + r * cos(-TAU * t), 24 + r * sin(-TAU * t), 4, 6)
      },
      '海盐',
    ],
    [
      'book',
      '咒书',
      (g, t) => {
        for (const d of [-1, 1]) {
          g.poly(
            [
              [24, 24],
              [24 + 16 * d, 19],
              [24 + 18 * d, 35],
              [24, 40],
            ],
            2,
          )
          loop(4, (i) => g.line(24 + 4 * d, 26 + 3 * i, 24 + 13 * d, 23 + 3 * i, 4))
        }
        g.star(24, 13 - 5 * wave(t), 7, 5, t * TAU, 5)
      },
    ],
    [
      'lamp',
      '许愿灯',
      (g, t) => {
        g.rect(20, 8, 8, 4, 3)
        g.line(14, 36, 20, 12, 2)
        g.line(34, 36, 28, 12, 2)
        g.rect(12, 35, 24, 5, 3)
        const a = 4 + 4 * wave(t)
        g.diamond(24, 25, a, a + 4, 4)
        g.spark(24, 25, 4, 5)
      },
      '柠檬',
    ],
    [
      'summon',
      '召唤阵',
      (g, t) => {
        g.ring(24, 37, 20, 6, 3, 2)
        loop(7, (i, p) => {
          const a = (p + t) * TAU,
            x = 24 + 18 * cos(a),
            y = 37 + 5 * sin(a)
          g.line(x, y, x, y - 10 - 18 * wave(t + p), 2 + (i % 4))
        })
        g.star(24, 17 + wave(t) * 7, 8, 4, t * TAU, 5)
      },
    ],
    [
      'orb',
      '魔力球',
      (g, t) => {
        g.disk(24, 24, 13, 2)
        g.disk(23, 23, 10, 3)
        g.disk(22, 22, 6, 4)
        loop(3, (i, p) => g.arc(24, 24, 16 + 3 * i, 16 + 3 * i, (p + t) * TAU, (p + t) * TAU + 2, 3 + i, 2))
        g.spark(20, 20, 5)
      },
    ],
    [
      'cloak',
      '隐身',
      (g, t) => {
        loop(34, (i) => {
          if (g.random(i) < wave(t)) return
          const r = 5 + floor(0.28 * i)
          g.line(24 - r, 7 + i, 24 + r, 7 + i, 2 + (i % 2))
        })
        g.rect(19, 15, 3, 2, 5)
        g.rect(26, 15, 3, 2, 5)
      },
    ],
    [
      'curse-eye',
      '窥探之眼',
      (g, t) => {
        const h = 1 + 10 * wave(t)
        g.oval(24, 24, 18, h, 4)
        g.oval(24 + 7 * sin(TAU * t), 24, 5, h * 0.9, 1)
        g.dot(22 + 7 * sin(TAU * t), 22, 5)
        for (const d of [-1, 1]) g.line(24, 24 + d * (h + 2), 24, 24 + d * (h + 6), 3)
      },
      '樱桃',
    ],
    [
      'infinity',
      '无穷咒',
      (g, t) => {
        loop(48, (i, p) => {
          const a = (t + p) * TAU
          g.disk(24 + 18 * cos(a), 24 + 10 * sin(2 * a), 1 + 2 * p, 2 + floor(p * 4))
        })
      },
    ],
    [
      'crystal',
      '悬晶',
      (g, t) => {
        const x = 24 + 3 * sin(TAU * t),
          y = 20 + 5 * wave(t)
        g.diamond(24, y, 11, 16, 3)
        g.poly(
          [
            [24, y - 16],
            [x, y],
            [24, y + 16],
            [13, y],
          ],
          2,
        )
        g.line(24, y - 16, x, y, 5)
        g.line(x, y, 35, y, 4)
        g.oval(24, 43, 8, 1, 1)
      },
      '海盐',
    ],
    [
      'rewind',
      '时间倒流',
      (g, t) => {
        g.ring(24, 24, 16, 16, 4, 2)
        loop(12, (i, p) => g.ray(24, 24, p * TAU, 12, 14, 3))
        g.ray(24, 24, -TAU * t, 0, 7, 5, 2)
        g.ray(24, 24, -TAU * t * 4, 0, 11, 6)
        g.arc(24, 24, 21, 21, -TAU * t, -TAU * t + 2, 3)
      },
      '柠檬',
    ],
  ])
}
