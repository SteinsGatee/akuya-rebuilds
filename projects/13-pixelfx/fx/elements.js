import { TAU, sin, cos, abs, floor, cycle, wave, peak, loop, ease, max, min } from '../raster.js'

function flame(g, x, y, w, h, t) {
  for (let k = 1; k <= 4; k++) {
    const tall = h * (1.1 - 0.21 * k)
    for (let j = 0; j < tall; j++) {
      const r = j / tall,
        a = r * r
      const d = sin(t * TAU + j * 0.3) * a * w * 0.5 + sin(t * TAU * 2 + j * 0.6) * r * 1.5
      const v = w * (1.15 - 0.18 * k) * (1 - a) * (0.72 + 0.27 * sin(r * 5 + 0.2))
      g.line(x + d - v, y - j, x + d + v, y - j, k + 1)
    }
  }
}

function bubble(g, x, y, r) {
  g.ring(x, y, r, r, 3)
  g.arc(x, y, r, r, 3.7, 4.6, 5)
  g.dot(x + 0.6 * r, y + 0.5 * r, 4)
}

function sparks(g, t, y, range) {
  loop(12, (i) => {
    const p = cycle(t + g.random(i))
    g.dot(24 + (g.random(i + 14) - 0.5) * range + sin(p * 6) * 2, y - p * 26, 4 - floor(p * 3))
  })
}

export function elements(group) {
  group('焰火', '熔岩', [
    [
      'hearth',
      '篝火',
      (g, t) => {
        g.oval(24, 39, 17, 3, 1)
        for (const side of [-1, 1]) {
          g.line(24 - 12 * side, 34, 24 + 12 * side, 40, 2, 4)
          g.line(24 - 12 * side, 33, 24 + 12 * side, 39, 3)
          flame(g, 24 + side * 6, 35, 6, 18 + 6 * wave(t + side * 0.3), t + side * 0.4)
        }
        flame(g, 24, 36, 9, 28 + 7 * wave(2 * t), t)
        sparks(g, t, 31, 28)
      },
    ],
    [
      'match',
      '火柴',
      (g, t) => {
        g.line(13, 41, 27, 23, 2, 3)
        g.line(12, 40, 26, 22, 4)
        flame(g, 28, 23, 4, 16 + 3 * wave(2 * t), t)
        g.disk(27, 23, 2, 1)
      },
    ],
    [
      'wick',
      '将熄未熄',
      (g, t) => {
        g.rect(19, 26, 11, 14, 3)
        g.rect(20, 26, 3, 13, 4)
        g.oval(24, 26, 5, 2, 5)
        g.line(24, 26, 24, 21, 1)
        flame(g, 24, 22, 5 - 2 * wave(t), 17 - 12 * wave(t), t)
        g.line(28, 25, 28, 28 + 5 * t, 5, 2)
      },
      '柠檬',
    ],
    [
      'torch',
      '火炬',
      (g, t) => {
        g.rect(21, 25, 6, 19, 1)
        g.rect(22, 31, 2, 12, 3)
        g.poly(
          [
            [14, 24],
            [34, 24],
            [28, 32],
            [20, 32],
          ],
          2,
        )
        g.rect(14, 24, 21, 2, 4)
        flame(g, 24, 23, 9, 21, t)
        sparks(g, t, 22, 23)
      },
    ],
    [
      'corona',
      '火环',
      (g, t) => {
        loop(15, (i, p) => {
          const a = TAU * (p + t),
            r = 14 + 2 * sin(3 * a + TAU * t)
          g.arc(24, 24, r, r, a, a + 0.7, 2, 3)
          const x = 24 + r * cos(a),
            y = 24 + r * sin(a)
          g.disk(x, y, 2, 4)
          g.ray(x, y, a + 0.7, 0, 6 * g.random(i), 3)
        })
      },
    ],
    [
      'jet',
      '尾焰',
      (g, t) => {
        g.rect(5, 17, 9, 15, 1)
        g.rect(9, 18, 5, 13, 3)
        loop(11, (i) => {
          const len = (1 - Math.abs(i - 5) / 7) * (25 + 6 * sin(i + TAU * t * 3))
          g.line(14, 19 + i, 14 + len, 19 + i, 2 + (i % 2))
          g.line(14, 19 + i, 14 + len * 0.75, 19 + i, 4)
          g.line(14, 19 + i, 14 + len * 0.45, 19 + i, 5)
        })
      },
      '海盐',
    ],
    [
      'heatrise',
      '地热',
      (g, t) => {
        g.oval(24, 37, 18, 4, 2)
        g.oval(24, 36, 15, 2, 4)
        loop(5, (i) =>
          loop(19, (j) =>
            g.dot(
              9 + i * 7 + 2 * sin(0.45 * j + TAU * t + i),
              34 - j - wave(t + i * 0.3) * 6,
              j > 12 ? 2 : 4,
            ),
          ),
        )
      },
    ],
    [
      'sparkler',
      '手持烟花',
      (g, t, f) => {
        g.line(14, 44, 24, 21, 3, 2)
        loop(15, (i) => {
          const a = TAU * g.random(i + f * 8)
          g.ray(24, 21, a, 3, 4 + 16 * g.random(i + f * 5), 3 + (i % 3))
        })
        g.star(24, 21, 7, 7, t * TAU, 5)
      },
      '柠檬',
    ],
    [
      'chimney',
      '小烟囱',
      (g, t) => {
        g.rect(18, 31, 12, 14, 1)
        g.rect(16, 29, 16, 4, 3)
        loop(5, (i, p) => {
          const s = cycle(t + p)
          g.disk(24 + 8 * sin(s * 6) * s, 28 - 24 * s, 2 + 5 * s, 1 + (i % 3))
        })
      },
      '铂金',
    ],
    [
      'ghostfire',
      '灵火',
      (g, t) => {
        const y = 28 + wave(t) * 6
        flame(g, 24, y, 9, 23, t)
        g.oval(24, y, 7, 4, 4)
        g.rect(21, y - 1, 2, 3, 1)
        g.rect(26, y - 1, 2, 3, 1)
        g.oval(24, 40, 10 - 4 * wave(t), 1, 1)
      },
      '极光',
    ],
    [
      'firefall',
      '火瀑',
      (g, t) => {
        loop(11, (i) => {
          const x = 9 + 3 * i
          g.line(x, 5, x, 9 + 18 * wave(t + i * 0.23), 1 + (i % 3), 3)
          const y = 6 + 36 * cycle(t + g.random(i))
          g.line(x, y, x, y + 4, 4)
          g.dot(x, y + 5, 5)
        })
      },
    ],
    [
      'ember',
      '余烬',
      (g, t) => {
        g.oval(24, 39, 19, 4, 1)
        loop(14, (i) =>
          g.disk(8 + 32 * g.random(i), 39 - 4 * g.random(i + 20), 2, 2 + floor(2.9 * wave(t + i * 0.3))),
        )
        sparks(g, t, 35, 32)
      },
    ],
    [
      'furnace',
      '炉芯',
      (g, t) => {
        g.disk(24, 24, 17, 1)
        g.ring(24, 24, 16, 16, 3)
        flame(g, 24, 34, 13, 28, t)
        loop(5, (i) => g.line(12 + i * 6, 12, 12 + i * 6, 36, 1, 2))
      },
    ],
    [
      'rocket',
      '焰火升空',
      (g, t) => {
        const y = 45 - 39 * ease(t)
        g.line(23, y, 23, 45, 2)
        g.line(23, y, 23, y + 8, 4, 3)
        g.diamond(23, y, 3, 6, 5)
        if (t > 0.45) g.burst(23, y, (t - 0.45) / 0.55, 31, 22, 4, 16)
      },
      '樱桃',
    ],
    [
      'pinwheel',
      '火轮',
      (g, t) => {
        for (let i = 0; i < 4; i++) {
          const a = t * TAU + (i * Math.PI) / 2
          loop(16, (j, p) =>
            g.disk(
              24 + cos(a - p * 1.6) * p * 22,
              24 + sin(a - p * 1.6) * p * 22,
              3 - 2 * p,
              5 - floor(p * 3),
            ),
          )
        }
      },
    ],
    [
      'flare',
      '信号弹',
      (g, t) => {
        const x = 6 + 35 * t,
          y = 33 - 25 * peak(t)
        g.line(x - 3, y + 7, x, y, 4, 3)
        g.spark(x, y, 6 + wave(4 * t) * 2, 5)
        loop(13, (i, p) => g.disk(x - 9 * p + sin(p * 7), y + 18 * p, 3 - p * 2, 3 - floor(2 * p)))
      },
      '樱桃',
    ],
  ])
  group('水与冰', '海盐', [
    [
      'dew',
      '水珠',
      (g, t) => {
        const y = 7 + 28 * t * t
        g.poly(
          [
            [24, y - 7],
            [29, y],
            [19, y],
          ],
          3,
        )
        g.disk(24, y, 5, 3)
        g.disk(22, y, 2, 5)
        g.oval(24, 42, 4 + t * 7, 1 + 2 * t, 2)
      },
    ],
    [
      'ripple',
      '涟漪',
      (g, t) => {
        loop(3, (i, p) => {
          const s = cycle(t + p)
          g.ring(24, 25, 22 * s, 9 * s, 5 - floor(s * 4))
          g.arc(24, 25, 22 * s, 9 * s, 3.4, 4.1, 5)
        })
      },
    ],
    [
      'splash',
      '溅落',
      (g, t) => {
        g.oval(24, 36, 6 + t * 15, 2, 3)
        loop(13, (i) => {
          const x = 24 + 2.7 * (i - 6) * t,
            y = 36 - peak(t) * (13 + 18 * g.random(i))
          g.line(24, 36, x, y, 2, 2)
          g.disk(x, y, 1 + g.random(i + 21), 4)
          g.dot(x, y - 2, 5)
        })
      },
    ],
    [
      'fountain',
      '喷泉',
      (g, t) => {
        g.oval(24, 39, 19, 4, 2)
        g.rect(22, 28, 5, 12, 1)
        for (const d of [-1, 1])
          loop(23, (i, p) => {
            const s = cycle(p + t),
              x = 24 + d * 18 * s,
              y = 30 - 100 * s * (1 - s) + 9 * s
            g.disk(x, y, 1 + s, 3 + (i % 3))
          })
      },
    ],
    [
      'bath',
      '泡泡',
      (g, t) => {
        loop(11, (i) => {
          const s = cycle(t + g.random(i))
          bubble(g, 6 + 34 * g.random(i + 12) + sin(s * 8), 48 - 51 * s, 1 + 5 * g.random(i + 42))
        })
      },
    ],
    [
      'fall',
      '飞瀑',
      (g, t) => {
        g.rect(11, 1, 24, 36, 2)
        g.rect(15, 1, 14, 36, 3)
        loop(9, (i) => {
          const y = cycle(t + g.random(i)) * 31
          g.line(11 + i * 3, y, 11 + i * 3, y + 7, i % 3 === 0 ? 5 : 4, 2)
          g.disk(8 + i * 4, 38 - 3 * wave(t + i * 0.24), 4, 3 + (i % 3))
        })
      },
    ],
    [
      'swirl',
      '漩涡',
      (g, t) => {
        loop(3, (i) =>
          loop(80, (j, p) => {
            const a = TAU * (i / 3 + t + 1.25 * p)
            g.disk(24 + 21 * p * cos(a), 24 + 10 * p * sin(a) + 6 * (1 - p), 1 + p, 2 + floor(4 * p))
          }),
        )
      },
    ],
    [
      'tide',
      '浪尖',
      (g, t) => {
        loop(48, (i) => {
          const h = floor(6 * sin(i * 0.17 - t * TAU) + 4 * sin(i * 0.25 + t * TAU))
          g.rect(i, 24 + h, 1, 16 - h, 2)
          g.rect(i, 24 + h, 1, 5 + 3 * wave(i * 0.12), 3)
          g.rect(i, 24 + h, 1, 2, 5)
        })
      },
    ],
    [
      'geyser',
      '间歇泉',
      (g, t) => {
        const h = 36 * peak(t) ** 2
        g.oval(24, 42, 15, 3, 2)
        loop(7, (i) => {
          const x = 24 + (i - 3) * 1.5,
            y = 42 - h * (0.55 + g.random(i) * 0.45)
          g.line(x, 42, x, y, 3 + (i % 3), 2)
          g.disk(x + (i - 3) * 3, y - 6, 2, 4)
        })
      },
    ],
    [
      'fishjump',
      '鱼跃',
      (g, t) => {
        const x = 4 + 40 * t,
          y = 39 - 30 * peak(t)
        g.oval(x, y, 5, 3, 3)
        g.dot(x + 3, y - 1, 5)
        g.poly(
          [
            [x - 4, y],
            [x - 9, y - 4],
            [x - 9, y + 3],
          ],
          4,
        )
        g.ring(6, 40, 16 * t, 3 * t, 2)
        g.ring(42, 40, 16 * (1 - t), 3 * (1 - t), 3)
      },
    ],
    [
      'shard',
      '冰棱',
      (g, t) => {
        const h = 14 + 22 * wave(t)
        g.poly(
          [
            [16, 40],
            [24, 40 - h],
            [33, 40],
          ],
          3,
        )
        g.poly(
          [
            [24, 40 - h],
            [24, 40],
            [33, 40],
          ],
          2,
        )
        g.line(24, 40 - h, 17, 39, 5)
        g.spark(26, 45 - h, 3)
      },
    ],
    [
      'snowflake',
      '雪花',
      (g, t) => {
        loop(6, (i, p) => {
          const a = (t + p) * TAU
          g.ray(24, 24, a, 0, 17, 4, 2)
          for (const d of [-1, 1])
            for (const r of [7, 12]) g.ray(24 + r * cos(a), 24 + r * sin(a), a + d * 0.85, 0, 6, 5)
        })
        g.ring(24, 24, 4, 4, 2)
      },
      '铂金',
    ],
    [
      'freeze',
      '结冰',
      (g, t) => {
        g.disk(24, 24, 14, 2)
        loop(9, (i, p) => {
          const a = p * TAU,
            h = 12 * wave(t + p * 0.22)
          g.ray(24, 24, a, 9, 9 + h, 4, 4)
          g.ray(24, 24, a, 7, 10 + h, 5)
        })
        g.star(24, 24, 10 + wave(t) * 3, 6, 0, 3)
      },
    ],
    [
      'glacier',
      '冰山',
      (g, t) => {
        for (let i = 0; i < 6; i++) {
          const x = 7 + i * 7,
            h = 10 + wave(t + i * 0.07) * 21
          g.poly(
            [
              [x - 6, 40],
              [x + 1, 40 - h],
              [x + 5, 40],
            ],
            2 + (i % 3),
          )
          g.line(x, 41 - h, x - 5, 39, 5)
        }
      },
    ],
    [
      'crack',
      '裂开',
      (g, t, f) => {
        g.disk(24, 24, 18, 2)
        g.ring(24, 24, 17, 17, 3)
        loop(6, (i, p) =>
          g.bolt(
            24,
            24,
            24 + cos(p * TAU) * 19 * ease(t),
            24 + sin(p * TAU) * 19 * ease(t),
            i + floor(f / 9),
            5,
            1,
            2,
          ),
        )
      },
    ],
    [
      'melt',
      '融化',
      (g, t) => {
        const h = 22 * (1 - t)
        g.oval(24, 38, 7 + 16 * t, 3 + 2 * t, 3)
        g.rect(13, 37 - h, 22, h, 2)
        g.rect(16, 37 - h, 17, h, 4)
        g.line(18, 37 - h, 18, 37, 5)
        bubble(g, 26 + 12 * t, 35 - 31 * t, 3)
      },
    ],
  ])
  group('电流', '极光', [
    [
      'thunder',
      '落雷',
      (g, t, f) => {
        g.bolt(26, 1, 21, 40, f >> 1, 2, 5, 7)
        g.bolt(26, 1, 21, 40, f >> 1, 5, 2, 7)
        g.bolt(25, 19, 40, 32, f, 4, 1, 3)
        g.spark(21, 39, 6 * wave(3 * t))
      },
    ],
    [
      'coil',
      '电极',
      (g, t, f) => {
        for (const x of [7, 40]) {
          g.rect(x - 3, 23, 7, 17, 1)
          g.disk(x, 19, 4, 3)
          g.disk(x - 1, 18, 2, 5)
        }
        g.bolt(7, 19, 40, 19, f, 3, 3, 7)
        g.bolt(7, 19, 40, 19, f, 5, 1, 7)
      },
    ],
    [
      'plasma',
      '等离子球',
      (g, t, f) => {
        g.ring(24, 24, 20, 20, 2)
        loop(7, (i, p) => {
          const a = TAU * (p + t)
          g.bolt(24, 24, 24 + 19 * cos(a), 24 + 19 * sin(a), i + f * 7, 3 + (i % 3), 1, 3)
        })
        g.disk(24, 24, 4 + wave(t), 4)
        g.disk(24, 24, 3, 5)
      },
    ],
    [
      'charge',
      '充能',
      (g, t) => {
        loop(15, (i) => {
          const a = TAU * g.random(i),
            p = cycle(t + g.random(i + 60))
          g.ray(24, 24, a, 22 * (1 - p), 25 * (1 - p), 3 + (i % 3))
        })
        g.disk(24, 24, 4 + 9 * t, 3)
        g.disk(24, 24, 3 + 5 * t, 5)
      },
      '海盐',
    ],
    [
      'buzzer',
      '电击标志',
      (g, t) => {
        g.ring(24, 24, 16 + 3 * wave(2 * t), 16 + 3 * wave(2 * t), 2, 2)
        g.poly(
          [
            [25, 6],
            [13, 26],
            [23, 26],
            [18, 42],
            [35, 20],
            [25, 20],
            [31, 6],
          ],
          3 + floor(3 * wave(t) * 0.99),
        )
      },
      '柠檬',
    ],
    [
      'tesla',
      '磁塔',
      (g, t, f) => {
        g.rect(21, 18, 7, 25, 1)
        g.rect(13, 39, 23, 5, 2)
        loop(4, (i) => g.oval(24, 19 + i * 5, 7, 2, 2 + (i % 2)))
        g.disk(24, 13, 6, 4)
        g.disk(22, 11, 2, 5)
        for (const d of [-1, 1]) g.bolt(24, 13, 24 + d * 20, 12 + 15 * wave(t + d * 0.3), f + d, 5, 1, 3)
      },
    ],
    [
      'data',
      '信号瀑布',
      (g, t) => {
        loop(10, (i) =>
          loop(12, (j) => {
            const y = cycle(t + g.random(i) - j * 0.05) * 48
            g.rect(4 * i + 5, y, 2, 1, j === 0 ? 5 : 1 + floor((12 - j) / 4))
          }),
        )
      },
      '林间',
    ],
    [
      'sonar',
      '雷达',
      (g, t) => {
        for (const r of [6, 12, 19]) g.ring(24, 24, r, r, 2)
        loop(18, (i) => g.ray(24, 24, TAU * t - i * 0.05, 1, 19, 5 - floor(i / 4)))
        g.spark(34, 14, 4 * wave(t))
        g.dot(17, 30, 5)
      },
      '林间',
    ],
    [
      'pulse',
      '心电图',
      (g, t) => {
        g.line(3, 24, 44, 24, 1)
        const x = t * 58 - 6
        g.path(
          [
            [2, 24],
            [x - 7, 24],
            [x - 5, 19],
            [x - 2, 27],
            [x, 7],
            [x + 2, 37],
            [x + 5, 21],
            [x + 8, 24],
            [45, 24],
          ],
          4,
        )
        g.spark(x, 7, 2, 5)
      },
      '林间',
    ],
    [
      'laser',
      '激光束',
      (g, t) => {
        const y = 13 + wave(t) * 21
        g.line(4, 24, 41, y, 2, 6)
        g.line(4, 24, 41, y, 3, 4)
        g.line(4, 24, 41, y, 5)
        g.star(40, y, 6, 6, t * TAU, 4)
      },
      '樱桃',
    ],
    [
      'scanner',
      '扫描线',
      (g, t) => {
        for (const x of [7, 40])
          for (const y of [8, 40]) {
            g.line(x, y, x + (x < 24 ? 7 : -7), y, 4, 2)
            g.line(x, y, x, y + (y < 24 ? 7 : -7), 4, 2)
          }
        const y = 9 + 30 * wave(t)
        g.rect(8, y - 3, 32, 4, 2)
        g.rect(7, y, 34, 1, 5)
      },
      '海盐',
    ],
    [
      'glitch',
      '错位',
      (g, t, f) => {
        loop(14, (i) => {
          const x = 15 + 10 * (g.random(f + i) - 0.5)
          g.rect(x, 10 + i * 2, 18, 2, 2 + (i % 4))
          g.rect(10 + (i % 6), 10 + i * 2, 3, 1, 6)
        })
      },
    ],
    [
      'magnet',
      '磁场',
      (g, t) => {
        for (const d of [-1, 1]) {
          loop(3, (i) => g.ring(24 + d * 8, 24, 3 + 3 * i + wave(t + i * 0.3), 5 + i * 6, 2 + i))
          g.rect(20 + d * 8, 18, 8, 12, 1)
          g.rect(20 + d * 8, 18, 8, 5, d === 1 ? 4 : 6)
        }
      },
    ],
    [
      'net',
      '节点链',
      (g, t, f) => {
        const points = [
          [6, 24],
          [19, 9],
          [39, 19],
          [28, 37],
          [12, 35],
        ]
        loop(5, (i) => {
          const a = points[i],
            b = points[(i + 1) % 5]
          g.bolt(...a, ...b, f + i, 3, 1, 2)
          g.disk(...a, 3, 4)
          g.disk(...a, 1, 5)
        })
      },
      '海盐',
    ],
    [
      'electric-cage',
      '电网',
      (g, t, f) => {
        loop(4, (i) => {
          const s = 8 + 10 * i
          g.bolt(s, 7, s, 40, f + i, 2, 2, 3)
          g.bolt(7, s, 40, s, f + 17 * i, 4, 1, 3)
        })
        g.spark(8 + 30 * wave(t), 18, 4)
      },
    ],
    [
      'equalizer',
      '频谱',
      (g, t) => {
        loop(11, (i) => {
          const h = 3 + 25 * wave(2 * t + g.random(i)) * wave(t + i * 0.15)
          g.rect(3 + i * 4, 40 - h, 3, h, 3)
          g.rect(3 + i * 4, 40 - h, 3, 2, 5)
          g.rect(3 + i * 4, 35 - h, 3, 1, 6)
        })
      },
      '林间',
    ],
  ])
}
