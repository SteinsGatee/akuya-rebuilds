import { TAU, sin, cos, abs, floor, cycle, wave, peak, loop, ease, min } from '../raster.js'

function cloud(g, x, y, s, c) {
  g.oval(x, y, 13 * s, 4 * s, c)
  g.disk(x - 5 * s, y - 3 * s, 5 * s, c)
  g.disk(x + 3 * s, y - 4 * s, 7 * s, c)
  g.arc(x + 3 * s, y - 4 * s, 7 * s, 7 * s, 3.9, 5.8, c + 1)
}
function leaf(g, x, y, w, h, c, d = 1) {
  g.poly(
    [
      [x, y],
      [x + d * w * 0.6, y - h * 0.1],
      [x + d * w, y - h],
      [x + d * w * 0.2, y - h * 0.8],
    ],
    c,
  )
  g.line(x, y, x + d * w * 0.7, y - h * 0.6, c + 1)
}
function bloom(g, x, y, r, t, n = 6) {
  loop(n, (i, p) => {
    const a = TAU * (p + t)
    g.disk(x + r * cos(a), y + r * sin(a), r * 0.55, 3 + (i % 2))
  })
  g.disk(x, y, r * 0.6, 6)
  g.dot(x - 1, y - 1, 5)
}

export function world(group) {
  group('天气', '海盐', [
    [
      'shower',
      '阵雨',
      (g, t) => {
        loop(31, (i) => {
          const d = cycle(t + g.random(i)),
            x = 50 * g.random(i + 75) - d * 7,
            y = d * 52
          g.line(x, y, x + 1, y - 3 - (i % 5), 2 + (i % 4))
        })
      },
    ],
    [
      'drizzle',
      '檐下雨',
      (g, t) => {
        g.rect(0, 5, 48, 4, 1)
        g.rect(0, 9, 48, 2, 3)
        loop(7, (i) => {
          const d = cycle(t + g.random(i)),
            x = 4 + i * 7
          g.oval(x, 11 + d * d * 32, 1, 2, 4)
          if (d < 0.4) g.ring(x, 42, 14 * d, 5 * d, 3)
        })
      },
    ],
    [
      'storm',
      '雷暴云',
      (g, t, f) => {
        loop(8, (i) =>
          g.line(8 + i * 4, 18 + cycle(t + i * 0.3) * 21, 6 + i * 4, 25 + cycle(t + i * 0.3) * 21, 3),
        )
        if (f % 12 < 6) g.bolt(24, 15, 20, 41, f >> 1, 5, 2, 5)
        cloud(g, 23, 16, 1.4, 2)
      },
      '铂金',
    ],
    [
      'flurry',
      '小雪',
      (g, t) => {
        loop(29, (i) => {
          const s = cycle(t + g.random(i)),
            x = g.random(i + 47) * 48 + 3 * sin(s * 8)
          if (i % 5 === 0) g.spark(x, 49 * s, 2, 5)
          else g.dot(x, 49 * s, 3 + (i % 3))
        })
      },
      '铂金',
    ],
    [
      'mist',
      '晨雾',
      (g, t) => {
        loop(7, (i) => {
          const x = 23 + 9 * sin(t * TAU + i),
            y = 11 + 4 * i
          g.oval(x, y, 8 + 9 * g.random(i), 1, (i % 3) + 2)
          g.dot(x + 10, y, 5)
        })
      },
      '铂金',
    ],
    [
      'cirrus',
      '卷云',
      (g, t) => {
        cloud(g, 12 + 7 * sin(TAU * t), 14, 0.8, 2)
        cloud(g, 27 + 5 * cos(TAU * t), 29, 1.3, 3)
        g.line(8, 35, 30, 35, 4)
      },
    ],
    [
      'gust',
      '阵风',
      (g, t) => {
        for (const i of [0, 1, 2]) {
          const x = 8 + cycle(t + 0.27 * i) * 28,
            y = 11 + 12 * i
          g.line(x - 18, y, x, y, 3 + i)
          g.arc(x, y - 4, 4, 4, -2.6, 1.6, 3 + i)
        }
      },
    ],
    [
      'twister',
      '龙卷风',
      (g, t) => {
        loop(11, (i, p) => {
          const x = 24 + 5 * sin(6 * p + TAU * t),
            r = 18 - 15 * p
          g.oval(x, 7 + 36 * p, r, 3, 1 + (i % 3))
          g.arc(x, 7 + 36 * p, r, 3, t * TAU + i * 0.8, t * TAU + i * 0.8 + 2, 5)
        })
      },
      '铂金',
    ],
    [
      'rainbow',
      '雨后',
      (g, t) => {
        for (let i = 0; i < 5; i++) g.arc(24, 35, 20 - i * 2, 23 - i * 2, Math.PI, TAU, 1 + i, 2)
        cloud(g, 9 + 4 * wave(t), 34, 0.7, 3)
        cloud(g, 36 - 4 * wave(t), 32, 0.6, 3)
      },
      '樱桃',
    ],
    [
      'hail',
      '冰雹',
      (g, t) => {
        loop(12, (i) => {
          const s = cycle(t + g.random(i)),
            y = s < 0.7 ? (40 * s) / 0.7 : 40 - 10 * peak((s - 0.7) / 0.3)
          g.diamond(3 + i * 3.7, y, 2, 2, 3 + (i % 3))
        })
      },
    ],
    [
      'sunray',
      '日光柱',
      (g, t) => {
        for (let i = 0; i < 4; i++) {
          const x = 13 + i * 11 + 3 * sin(TAU * t + i)
          g.poly(
            [
              [x, 2],
              [x + 3, 2],
              [x - 5, 42],
              [x - 12, 42],
            ],
            (i % 2) + 2,
          )
          g.spark(x - 5, 13 + 14 * wave(t + i * 0.25), 2, 5)
        }
      },
      '柠檬',
    ],
    [
      'dusk',
      '落日',
      (g, t) => {
        const y = 12 + 21 * wave(t)
        g.disk(24, y, 11, 4)
        g.rect(0, 31, 48, 17, 0)
        loop(6, (i) => g.oval(24 + 4 * sin(t * TAU + i), 31 + 2 * i, 16 - i * 2, 0, 2 + (i % 3)))
      },
      '熔岩',
    ],
    [
      'dune',
      '沙尘',
      (g, t) => {
        loop(31, (i) => {
          const x = 48 * cycle(t + g.random(i)),
            y = 23 + 19 * g.random(i + 41) + sin(x / 6) * 5
          g.line(x, y, x + g.random(i + 53) * 5, y, 1 + (i % 4))
        })
        g.oval(21, 43, 19, 3, 2)
      },
      '柠檬',
    ],
    [
      'blizzard',
      '风雪暴',
      (g, t) => {
        loop(25, (i) => {
          const s = cycle(t + g.random(i)),
            x = 54 - 58 * s,
            y = 35 * g.random(i + 91) + 14 * s
          g.line(x, y, x + 6, y - 2, 2 + (i % 3))
          if (i % 3 === 0) g.spark(x, y, 1.7, 5)
        })
      },
      '铂金',
    ],
    [
      'aurora',
      '极光帘',
      (g, t) => {
        loop(48, (i) => {
          const y = 18 + 6 * sin(i * 0.17 + t * TAU),
            h = 14 + 9 * wave(i * 0.07 + t)
          g.line(i, y, i, y + h, 1 + (i % 2))
          g.line(i, y, i, y + h * 0.33, 3)
          g.dot(i, y, 4)
        })
        loop(8, (i) => g.dot(46 * g.random(i), 9 * g.random(i + 9), 5))
      },
      '林间',
    ],
    [
      'cloudbreak',
      '云隙',
      (g, t) => {
        g.disk(24, 19, 9, 4)
        loop(10, (i, p) => g.ray(24, 19, TAU * (p + t), 12, 16, 4, 2))
        cloud(g, 22 - 12 * wave(t), 25, 1, 3)
        cloud(g, 27 + 10 * wave(t), 31, 1, 2)
      },
      '柠檬',
    ],
  ])
  group('草木', '林间', [
    [
      'sprout',
      '萌发',
      (g, t) => {
        const y = 37 - 25 * ease(t)
        g.oval(24, 38, 11, 3, 1)
        g.line(24, 38, 24, y, 3, 2)
        leaf(g, 24, y + 4, 15 * t, 10 * t, 3, -1)
        leaf(g, 24, y + 10, 12 * t, 8 * t, 2)
      },
    ],
    [
      'bloom',
      '花开',
      (g, t) => {
        g.line(24, 42, 24, 19, 2, 2)
        leaf(g, 24, 35, 11, 6, 3)
        bloom(g, 24, 19, 10 * wave(t), t / 6)
      },
      '樱桃',
    ],
    [
      'ivy',
      '攀藤',
      (g, t) => {
        loop(34, (i) => {
          const x = 24 + 5 * sin(i * 0.3 + TAU * t)
          g.disk(x, 40 - i, 1, 2)
          if (i % 6 === 0) leaf(g, x, 40 - i, 8, 6, 3, i % 12 === 0 ? -1 : 1)
        })
      },
    ],
    [
      'lotus',
      '睡莲',
      (g, t) => {
        g.oval(24, 33, 18, 5, 1)
        loop(7, (i) => {
          const x = 24 + (i - 3) * (2 + 3 * wave(t)),
            y = 13 + 2 * abs(i - 3)
          g.poly(
            [
              [24, 32],
              [x - 4, y + 6],
              [x, y],
              [x + 4, y + 6],
            ],
            (i % 2) + 3,
          )
          g.line(x, y, 24, 31, 5)
        })
        g.oval(24, 31, 6, 2, 6)
      },
      '樱桃',
    ],
    [
      'mushroom',
      '蘑菇伞',
      (g, t) => {
        const y = 22 + wave(t) * 5
        g.oval(24, 31, 5, 10, 4)
        g.oval(24, y, 15, 10, 3)
        g.rect(8, y + 1, 33, 9, 0)
        g.oval(24, y, 16, 3, 2)
        g.disk(18, y - 6, 2, 5)
        g.disk(29, y - 5, 3, 5)
        g.oval(24, 31, 4, 5, 4)
        g.dot(22, 31, 1)
        g.dot(26, 31, 1)
        g.dot(16 + 2 * sin(TAU * t), y - 5, 4)
      },
      '樱桃',
    ],
    [
      'fern',
      '蕨叶',
      (g, t) => {
        loop(11, (i, p) => {
          const x = 24 + 5 * p * sin(TAU * t),
            y = 42 - i * 3
          g.line(24, 42, x, y, 2)
          for (const side of [-1, 1]) leaf(g, x, y, 13 - 9 * p, 6, 2 + (i % 2), side)
        })
      },
    ],
    [
      'orchard',
      '果树',
      (g, t) => {
        g.rect(21, 26, 6, 16, 1)
        for (const [x, y] of [
          [16, 21],
          [31, 23],
          [24, 15],
        ])
          g.disk(x + 2 * sin(t * TAU), y, 10, 2)
        loop(8, (i) =>
          g.disk(13 + 21 * g.random(i) + 2 * sin(t * TAU), 12 + 15 * g.random(i + 12), 2, i % 2 ? 6 : 4),
        )
        g.disk(35, 23 + 18 * t * t, 2, 6)
      },
    ],
    [
      'tumble',
      '落叶',
      (g, t) => {
        loop(7, (i) => {
          const p = cycle(t + g.random(i)),
            x = 11 + 24 * g.random(i + 70) + 8 * sin(p * TAU)
          leaf(g, x, p * 52, 3 + 3 * wave(p * 3), 5, 2 + (i % 3), sin(p * 19) > 0 ? 1 : -1)
        })
      },
      '柠檬',
    ],
    [
      'petals',
      '樱吹雪',
      (g, t) => {
        loop(15, (i) => {
          const s = cycle(t + g.random(i)),
            x = 4 + 42 * g.random(i + 23) - 8 * s + 4 * sin(s * 12)
          g.oval(x, s * 48, 1 + wave(s * 5), 1, 3 + (i % 3))
          g.dot(x + 1, s * 48 - 1, 5)
        })
      },
      '樱桃',
    ],
    [
      'cactus',
      '仙人掌',
      (g, t) => {
        g.rect(20, 15, 9, 26, 2)
        g.disk(24, 15, 4, 3)
        for (const d of [-1, 1])
          g.path(
            [
              [24, 32],
              [24 + d * 11, 29],
              [24 + d * 11, 20 + 4 * d],
            ],
            3,
            5,
          )
        g.line(22, 16, 22, 36, 4)
        bloom(g, 25, 11, 3 + 2 * wave(t), t, 5)
      },
    ],
    [
      'grass',
      '风吹草',
      (g, t) => {
        loop(16, (i) => {
          const x = 4 + 2.6 * i,
            h = 6 + 18 * g.random(i)
          g.poly(
            [
              [x - 2, 41],
              [x + 5 * sin(TAU * t + x * 0.17), 41 - h],
              [x + 2, 41],
            ],
            2 + (i % 3),
          )
        })
      },
    ],
    [
      'dandelion',
      '蒲公英',
      (g, t) => {
        g.line(14, 42, 18, 22, 3, 2)
        g.disk(18, 22, 7, 4)
        g.disk(18, 22, 4, 2)
        loop(8, (i) => {
          const s = cycle(t + g.random(i)),
            x = 18 + 28 * s,
            y = 22 - s * 20 * g.random(i + 8) + sin(s * 8)
          g.spark(x, y, 1, 5)
          g.line(x, y + 1, x - 1, y + 3, 3)
        })
      },
    ],
    [
      'seed',
      '种子破壳',
      (g, t) => {
        g.oval(21 - 8 * t, 33, 6, 8, 2)
        g.oval(27 + 8 * t, 33, 6, 8, 3)
        const y = 35 - 22 * ease(t)
        g.line(24, 39, 24, y, 4, 2)
        leaf(g, 24, y, 9 * t, 6, 3)
      },
    ],
    [
      'thorn',
      '荆棘',
      (g, t) => {
        const w = 40 * wave(t)
        g.rect(4, 24, w, 4, 2)
        loop(floor(w / 5), (i) => {
          const x = 6 + i * 5
          g.poly(
            [
              [x - 2, 25],
              [x + 2, 25],
              [x + 2, 25 + (i % 2 ? 1 : -1) * (8 + 7 * g.random(i))],
            ],
            3,
          )
        })
      },
    ],
    [
      'wheat',
      '麦穗',
      (g, t) => {
        for (const x of [11, 24, 35]) {
          const dx = 4 * sin(TAU * t + x),
            y = x === 24 ? 9 : 16
          g.line(x, 42, x + dx, y, 2, 2)
          loop(5, (i) => g.oval(x + dx + (i % 2 ? 2 : -2), y + 3 * i, 2, 3, 3 + (i % 2)))
        }
      },
      '柠檬',
    ],
    [
      'bonsai',
      '盆景',
      (g, t) => {
        g.poly(
          [
            [10, 34],
            [38, 34],
            [34, 43],
            [14, 43],
          ],
          1,
        )
        g.path(
          [
            [23, 34],
            [28, 23],
            [19, 15],
            [25, 11],
          ],
          2,
          4,
        )
        for (const [x, y] of [
          [14, 26],
          [32, 19],
          [20, 11],
        ]) {
          g.oval(x + 2 * sin(t * TAU), y, 10, 4, 3)
          g.oval(x - 2, y - 3, 6, 2, 4)
          g.dot(x + cos(TAU * t) * 5, y + 2 * sin(TAU * t), 5)
        }
      },
    ],
  ])
  group('星空', '极光', [
    [
      'planet',
      '环星',
      (g, t) => {
        g.ring(24, 24, 22, 6, 2, 2)
        g.disk(24, 24, 14, 2)
        g.disk(22, 22, 12, 3)
        for (let i = -1; i <= 1; i++) g.oval(23 + 4 * sin(TAU * t + i * 2), 20 + i * 5, 5, 1, 4)
        g.arc(24, 24, 22, 6, 0, Math.PI, 5, 2)
        g.disk(24 + 22 * cos(TAU * t), 24 + 6 * sin(TAU * t), 2, 6)
      },
    ],
    [
      'crescent',
      '弯月',
      (g, t) => {
        g.disk(22, 24, 16, 3)
        g.disk(23, 23, 15, 4)
        g.disk(29, 18, 14, 0)
        g.spark(32, 18, 3 + 2 * wave(t))
        g.spark(38, 8, 2 * wave(t + 0.5))
      },
      '柠檬',
    ],
    [
      'sun',
      '日冕',
      (g, t) => {
        g.star(24, 24, 21, 12, t * TAU, 3, 0.63)
        g.disk(24, 24, 12, 4)
        g.disk(21, 21, 8, 5)
        g.disk(26 + 5 * sin(t * TAU), 29, 2, 3)
      },
      '柠檬',
    ],
    [
      'eclipse',
      '日蚀',
      (g, t) => {
        g.disk(24, 24, 15, 4)
        g.ring(24, 24, 16, 16, 5)
        g.disk(10 + 28 * wave(t), 23, 14, 1)
        g.spark(24 + 15 * cos(t * TAU), 24 + 15 * sin(t * TAU), 4)
      },
      '熔岩',
    ],
    [
      'comet',
      '彗星',
      (g, t) => {
        const x = 48 - 55 * t,
          y = -5 + 48 * t
        loop(15, (i, p) => g.disk(x + 27 * p, y - 18 * p + sin(p * 6), 5 - 4 * p, 1 + floor(3 * (1 - p))))
        g.disk(x, y, 4, 5)
        g.spark(x, y, 7)
      },
      '海盐',
    ],
    [
      'orbit',
      '双星',
      (g, t) => {
        g.ring(24, 24, 18, 10, 2)
        for (const d of [-1, 1]) {
          const x = 24 + d * 18 * cos(TAU * t),
            y = 24 + d * 10 * sin(TAU * t)
          g.disk(x, y, 5, d === 1 ? 3 : 6)
          g.spark(x - 1, y - 1, 2)
        }
      },
    ],
    [
      'galaxy',
      '星云旋臂',
      (g, t) => {
        loop(105, (i) => {
          const p = g.random(i),
            a = (t + p + (i % 3) / 3) * TAU
          g.dot(24 + 21 * p * cos(a) + 2 * g.random(i + 63), 24 + 15 * p * sin(a), 2 + (i % 4))
        })
        g.disk(24, 24, 4, 4)
        g.spark(24, 24, 7)
      },
    ],
    [
      'void',
      '黑洞',
      (g, t) => {
        loop(12, (i, p) => {
          const a = (t + p) * TAU
          g.arc(24, 24, 13 + i * 0.8, 6 + i * 0.8, a, a + 1.9, 1 + (i % 4))
        })
        g.disk(24, 24, 9, 1)
        g.ring(24, 24, 10, 10, 5)
        g.arc(24, 22, 22, 6, 0, Math.PI, 4, 2)
      },
      '熔岩',
    ],
    [
      'supernova',
      '超新星',
      (g, t) => {
        const r = 19 * peak(t)
        g.star(24, 24, r, 16, t, 2, 0.6)
        g.star(24, 24, r * 0.86, 8, -t, 4, 0.4)
        g.spark(24, 24, r + 3)
        g.burst(24, 24, t, 20, 22, 5)
      },
    ],
    [
      'warp',
      '跃迁',
      (g, t) => {
        loop(36, (i) => {
          const s = cycle(t + g.random(i)),
            a = g.random(i + 53) * TAU
          g.ray(24, 24, a, 3 + s * s * 13, 4 + s * s * 27, 2 + (i % 4))
        })
      },
      '海盐',
    ],
    [
      'ringgit',
      '陨石带',
      (g, t) => {
        loop(11, (i, p) => {
          const a = TAU * (p + t),
            x = 24 + 17 * cos(a),
            y = 24 + 11 * sin(a)
          g.star(x, y, 2 + 3 * g.random(i), 5, a, 2 + (i % 2), 0.83)
          g.dot(x - 1, y - 1, 4)
        })
      },
      '铂金',
    ],
    [
      'telescope',
      '望远镜',
      (g, t) => {
        const a = -1 + wave(t) * 0.8
        for (const x of [12, 36]) g.line(24, 23, x, 42, 2, 2)
        g.ray(24, 23, a, -12, 15, 3, 6)
        g.ray(24, 23, a, 11, 14, 5, 8)
        g.spark(36, 8, 3 * wave(t))
      },
    ],
    [
      'ufo',
      '飞碟',
      (g, t, f) => {
        const y = 16 + 5 * wave(t)
        g.poly(
          [
            [24, y],
            [12, 41],
            [36, 41],
          ],
          2,
        )
        g.oval(24, 41, 12, 2, 3)
        g.disk(24, y - 3, 8, 4)
        g.oval(24, y, 17, 5, 1)
        loop(6, (i) => g.disk(12 + 5 * i, y, 1, (i + f) % 3 === 0 ? 5 : 3))
      },
      '林间',
    ],
    [
      'probe',
      '探测器',
      (g, t) => {
        const a = TAU * t
        for (const d of [-1, 1]) {
          g.ray(24, 24, a, d * 6, d * 18, 3, 7)
          for (let j = 8; j <= 19; j += 4) g.ray(24, 24, a, j * d, (j + 1) * d, 2, 6)
        }
        g.rect(18, 18, 12, 12, 4)
        g.disk(24, 24, 4, 1)
        g.dot(23, 23, 5)
      },
      '铂金',
    ],
    [
      'lunar',
      '月相',
      (g, t) => {
        g.disk(24, 24, 17, 1)
        for (let i = -16; i <= 16; i++) {
          const w = Math.sqrt(17 * 17 - i * i)
          g.line(24 - w, 24 + i, 24 - w * cos(TAU * t), 24 + i, 4)
        }
        g.spark(42, 9, 2)
      },
      '铂金',
    ],
    [
      'north',
      '北斗',
      (g, t) => {
        const points = [
          [5, 12],
          [12, 18],
          [20, 18],
          [25, 28],
          [30, 39],
          [42, 32],
          [38, 22],
          [25, 28],
        ]
        g.path(points, 2)
        points.slice(0, -1).forEach(([x, y], i) => g.spark(x, y, 1 + 4 * wave(t + i / 7), 5))
      },
    ],
  ])
}
