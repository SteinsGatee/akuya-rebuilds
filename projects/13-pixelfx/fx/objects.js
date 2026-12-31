import { TAU, sin, cos, abs, floor, cycle, wave, peak, loop, ease, max } from '../raster.js'

function eyes(g, x, y, w = 3) {
  g.rect(x - w, y, 2, 3, 1)
  g.rect(x + w - 1, y, 2, 3, 1)
}
function heart(g, x, y, r, c) {
  g.disk(x - r * 0.46, y - r * 0.25, r * 0.52, c)
  g.disk(x + r * 0.46, y - r * 0.25, r * 0.52, c)
  g.poly(
    [
      [x - r * 0.91, y],
      [x + r * 0.91, y],
      [x, y + r],
    ],
    c,
  )
  g.dot(x - r * 0.5, y - r * 0.45, 5)
}

export function objects(group) {
  group('小动物', '林间', [
    [
      'moth',
      '月蛾',
      (g, t) => {
        for (const d of [-1, 1]) {
          const w = 3 + 13 * wave(2 * t)
          g.oval(24 + (d * w) / 2, 19, w / 2, 9, 3)
          g.oval(24 + (d * w) / 2, 30, w * 0.4, 5, 6)
          g.disk(24 + (d * w) / 2, 18, 2, 5)
          g.line(24, 16, 24 + d * 5, 10, 4)
        }
        g.oval(24, 24, 2, 10, 1)
      },
      '极光',
    ],
    [
      'bee',
      '蜜蜂',
      (g, t) => {
        const x = 24 + 7 * sin(TAU * t),
          y = 24 + 5 * wave(2 * t)
        g.oval(x - 3, y - 8, 5, 2 + wave(5 * t) * 5, 5)
        g.oval(x, y, 10, 6, 4)
        for (let i = 0; i < 3; i++) g.rect(x - 7 + 5 * i, y - 5, 2, 11, 1)
        g.dot(x + 7, y - 1, 1)
        g.line(x - 10, y, x - 13, y, 1)
      },
      '柠檬',
    ],
    [
      'cat',
      '猫咪眨眼',
      (g, t) => {
        g.poly(
          [
            [10, 25],
            [10, 9],
            [21, 17],
            [28, 17],
            [38, 9],
            [38, 25],
          ],
          3,
        )
        g.oval(24, 26, 14, 11, 3)
        for (const x of [17, 30]) g.rect(x, 22, 3, 1 + 5 * wave(t), 1)
        g.diamond(24, 29, 2, 1, 6)
        g.dot(16 + 2 * sin(TAU * t), 20, 5)
        for (const d of [-1, 1]) for (const y of [28, 31]) g.line(24 + d * 9, y, 24 + d * 19, y + 2, 5)
      },
      '柠檬',
    ],
    [
      'gull',
      '海鸥',
      (g, t) => {
        const y = 26 + 4 * wave(t)
        for (const d of [-1, 1]) {
          const v = 20 * sin(TAU * t)
          g.poly(
            [
              [24, y],
              [24 + d * 12, y - 5 + v * 0.5],
              [24 + d * 21, y + v],
              [24 + d * 10, y + v * 0.5],
            ],
            4,
          )
        }
        g.oval(24, y, 6, 3, 5)
        g.dot(27, y - 1, 1)
      },
      '铂金',
    ],
    [
      'bat',
      '蝙蝠',
      (g, t) => {
        const y = 24 + 3 * wave(2 * t)
        for (const d of [-1, 1]) {
          const a = 24 + d * 17,
            b = y + 11 * sin(TAU * t)
          g.poly(
            [
              [24, y],
              [a, b - 5],
              [a + d * 4, b + 4],
              [a - d * 2, b + 2],
              [a - d * 4, b + 6],
              [24, y + 6],
            ],
            2,
          )
          g.diamond(24 + d * 4, y - 6, 3, 6, 3)
        }
        g.disk(24, y, 7, 3)
        eyes(g, 24, y - 1)
      },
      '极光',
    ],
    [
      'firefly',
      '萤火虫群',
      (g, t) => {
        loop(9, (i) => {
          const x = 8 + 31 * g.random(i) + 4 * cos(t * TAU + i),
            y = 7 + 33 * g.random(i + 12) + 3 * sin(t * TAU + i * 2)
          g.disk(x, y, 3 * wave(2 * t + i * 0.1), 2)
          g.dot(x, y, 5)
        })
      },
    ],
    [
      'jelly',
      '水母',
      (g, t) => {
        const y = 16 + 6 * wave(t)
        loop(6, (i) =>
          loop(17, (j) => g.dot(13 + i * 4 + 2 * sin(j * 0.4 + TAU * t + i), y + 5 + j, 2 + (i % 3))),
        )
        g.oval(24, y, 12 + 3 * wave(t), 10, 3)
        g.arc(24, y, 10, 7, 3.6, 4.7, 5, 2)
        eyes(g, 24, y + 2)
      },
      '极光',
    ],
    [
      'school',
      '鱼群',
      (g, t) => {
        loop(6, (i) => {
          const x = 55 * cycle(t + g.random(i)) - 3,
            y = 7 + 6 * i + 2 * sin(TAU * t + i)
          g.oval(x, y, 4, 2, 2 + (i % 3))
          g.diamond(x - 5, y, 1, 2, 4)
          g.dot(x + 2, y, 5)
        })
      },
      '海盐',
    ],
    [
      'whale',
      '鲸鱼喷水',
      (g, t) => {
        const y = 29 + 3 * wave(t)
        g.oval(22, y, 15, 9, 3)
        g.oval(20, y + 4, 11, 4, 4)
        g.poly(
          [
            [33, y],
            [43, y - 11],
            [43, y - 3],
            [39, y + 1],
          ],
          3,
        )
        g.dot(13, y - 2, 1)
        for (const d of [-1, 1])
          loop(11, (i, p) => g.disk(20 + d * 9 * p, y - 9 - 15 * peak(p) * wave(t), 1, 5))
      },
      '海盐',
    ],
    [
      'frog',
      '青蛙跳',
      (g, t) => {
        const y = 35 - 22 * peak(t)
        g.oval(24, y, 10, 7, 3)
        for (const d of [-1, 1]) {
          g.disk(24 + d * 6, y - 6, 4, 4)
          g.disk(24 + d * 6, y - 7, 2, 1)
          g.line(24 + d * 7, y + 3, 24 + d * 14, y + 5 + 9 * peak(t), 2, 3)
        }
        g.line(21, y + 2, 27, y + 2, 1)
      },
    ],
    [
      'snail',
      '蜗牛',
      (g, t) => {
        const x = 13 + 18 * t,
          y = 31
        g.oval(x, y, 12, 4, 3)
        g.disk(x - 3, y - 9, 9, 6)
        loop(41, (i, p) => g.dot(x - 3 + cos(p * 12) * p * 8, y - 9 + sin(p * 12) * p * 8, 1))
        for (const d of [6, 10]) {
          g.line(x + 8, y, x + d, y - 9, 3)
          g.disk(x + d, y - 9, 1, 5)
        }
      },
    ],
    [
      'bunny',
      '兔子探头',
      (g, t) => {
        const y = 42 - 17 * wave(t)
        for (const d of [-1, 1]) {
          g.oval(24 + d * 6, y - 12, 3, 9, 5)
          g.oval(24 + d * 6, y - 12, 1, 6, 6)
        }
        g.oval(24, y, 12, 9, 5)
        eyes(g, 24, y - 2, 5)
        g.dot(24, y + 2, 6)
        g.rect(0, 39, 48, 9, 0)
        g.oval(24, 39, 19, 2, 2)
      },
      '樱桃',
    ],
    [
      'crab',
      '小蟹',
      (g, t) => {
        const x = 24 + 5 * sin(t * TAU)
        g.oval(x, 27, 11, 7, 3)
        eyes(g, x, 23, 4)
        for (const d of [-1, 1]) {
          loop(3, (i) =>
            g.line(x + d * (3 + i * 3), 31, x + d * (6 + i * 3), 35 + 2 * sin(t * TAU * 3 + i), 2, 2),
          )
          g.line(x + d * 8, 24, x + d * 14, 19, 3, 2)
          g.disk(x + d * 14, 17, 4, 4)
          g.diamond(x + d * 14, 13, 1 + 3 * wave(2 * t), 4, 0)
        }
      },
      '熔岩',
    ],
    [
      'penguin',
      '小企鹅',
      (g, t) => {
        const x = 24 + 3 * sin(t * TAU)
        g.oval(x, 25, 12, 16, 2)
        g.oval(x, 29, 9, 10, 5)
        for (const d of [-1, 1]) {
          g.line(x + d * 10, 22, x + d * 17, 25 + 6 * sin(t * TAU * d), 2, 4)
          g.oval(x + d * 6, 40, 4, 2, 6)
          g.disk(x + d * 5, 18, 2, 5)
          g.dot(x + d * 5, 18, 1)
        }
        g.diamond(x, 22, 3, 2, 6)
      },
      '铂金',
    ],
    [
      'chick',
      '出壳',
      (g, t) => {
        const y = 29 - 10 * wave(t)
        g.disk(24, y, 11, 4)
        eyes(g, 24, y - 2, 5)
        g.diamond(24, y + 2, 3, 2, 2)
        g.poly(
          [
            [10, 27],
            [16, 32],
            [21, 26],
            [27, 32],
            [33, 26],
            [38, 31],
            [33, 40],
            [15, 40],
          ],
          5,
        )
      },
      '柠檬',
    ],
    [
      'owl',
      '猫头鹰',
      (g, t) => {
        g.oval(24, 26, 14, 15, 2)
        g.line(7, 42, 42, 42, 1, 3)
        for (const d of [-1, 1]) {
          g.diamond(24 + d * 10, 14, 4, 7, 2)
          g.disk(24 + d * 7, 21, 6, 4)
          g.disk(24 + d * 7 + 2 * sin(TAU * t), 21, 3, 1)
          g.dot(23 + d * 7 + 2 * sin(TAU * t), 20, 5)
        }
        g.diamond(24, 27, 3, 4, 6)
        g.spark(38, 11 + 4 * cos(TAU * t), 2 + wave(2 * t), 5)
      },
      '柠檬',
    ],
  ])
  group('拾取', '柠檬', [
    [
      'coin',
      '金币',
      (g, t) => {
        const w = 2 + 11 * abs(cos(TAU * t)),
          y = 24 - 4 * wave(2 * t)
        g.oval(25, y + 1, w, 14, 2)
        g.oval(23, y, w, 14, 4)
        if (w > 4) {
          g.ring(23, y, w - 3, 11, 3)
          g.line(23, y - 6, 23, y + 6, 5, 2)
        }
        g.spark(23 + w * 0.7, y - 10, 3 * wave(2 * t))
      },
    ],
    [
      'loot',
      '宝箱',
      (g, t) => {
        const y = 22 - 12 * wave(t)
        g.rect(9, 23, 30, 16, 2)
        g.rect(12, 25, 24, 10, 3)
        g.rect(9, y - 5, 30, 7, 4)
        g.rect(21, 23, 6, 7, 5)
        g.dot(24, 26, 1)
        if (y < 17) loop(3, (i) => g.spark(16 + 8 * i, 19 - 4 * wave(t + i * 0.2), 2, 5))
      },
    ],
    [
      'extra-life',
      '加一颗心',
      (g, t) => {
        heart(g, 24, 24 + 5 * sin(TAU * t), 11 + 3 * wave(2 * t), 3)
        g.spark(32, 15 - 5 * wave(t), 3)
      },
      '樱桃',
    ],
    [
      'vial',
      '药水',
      (g, t) => {
        g.disk(24, 28, 13, 2)
        g.rect(19, 10, 11, 15, 2)
        g.rect(17, 8, 15, 4, 3)
        g.oval(24, 30, 10, 9, 4)
        g.oval(24, 25 + 3 * wave(t), 9, 3, 3)
        g.dot(21, 29 - 9 * t, 5)
        g.arc(24, 28, 11, 11, 2.7, 3.9, 5)
      },
      '林间',
    ],
    [
      'key',
      '钥匙',
      (g, t) => {
        const y = 12 + 5 * wave(t)
        g.ring(24, y, 8, 8, 3, 4)
        g.ring(24, y, 7, 7, 5)
        g.rect(22, y + 8, 5, 18, 4)
        g.rect(26, y + 17, 5, 3, 4)
        g.rect(26, y + 23, 8, 3, 4)
        g.spark(30, y - 6, 3 * wave(2 * t))
      },
    ],
    [
      'crown',
      '王冠',
      (g, t) => {
        const y = 35 - 5 * peak(t)
        g.poly(
          [
            [8, y - 18],
            [17, y - 10],
            [24, y - 23],
            [31, y - 10],
            [40, y - 18],
            [37, y],
            [11, y],
          ],
          4,
        )
        g.rect(11, y - 4, 27, 4, 3)
        g.diamond(24, y - 9, 4, 5, 6)
        g.spark(24, y - 23, 3)
        g.spark(8, y - 18, 2)
      },
    ],
    [
      'ruby',
      '红宝石',
      (g, t) => {
        const y = 17 + 5 * wave(t)
        g.poly(
          [
            [8, y],
            [15, y - 8],
            [33, y - 8],
            [40, y],
            [24, y + 18],
          ],
          2,
        )
        g.poly(
          [
            [8, y],
            [15, y - 8],
            [33, y - 8],
            [40, y],
          ],
          4,
        )
        g.poly(
          [
            [16, y],
            [31, y],
            [24, y + 17],
          ],
          3,
        )
        g.spark(12 + 24 * wave(t), y - 5, 3)
      },
      '樱桃',
    ],
    [
      'star-token',
      '星星',
      (g, t) => {
        g.star(24, 24 + 4 * wave(t), 17, 5, TAU * t, 2)
        g.star(23, 22 + 4 * wave(t), 15, 5, TAU * t, 4)
        g.spark(18, 20, 3)
      },
    ],
    [
      'pearl',
      '珍珠贝',
      (g, t) => {
        g.oval(24, 36, 15, 5, 3)
        loop(7, (i) => g.line(24, 36, 8 + i * 5, 29 - 18 * wave(t), 3 + (i % 2), 4))
        g.disk(24, 31 - 9 * wave(t), 7, 5)
        g.arc(24, 31 - 9 * wave(t), 6, 6, 0.2, 2.5, 4)
      },
      '海盐',
    ],
    [
      'map',
      '藏宝图',
      (g, t) => {
        g.rect(10, 10, 28, 28, 4)
        g.rect(8, 7, 32, 5, 3)
        g.rect(8, 36, 32, 5, 3)
        loop(8, (i) => g.dot(13 + i * 2, 24 + 6 * cos(i * 0.7), 1))
        g.line(25, 17, 33, 25, 2, 2)
        g.line(25, 25, 33, 17, 2, 2)
        g.spark(29, 21, 6 * wave(t))
      },
    ],
    [
      'pouch',
      '钱袋',
      (g, t) => {
        const y = 30 - 8 * peak(t)
        g.oval(24, y, 13, 11, 2)
        g.oval(23, y, 10, 9, 3)
        g.poly(
          [
            [24, y - 7],
            [16, y - 16],
            [32, y - 16],
          ],
          2,
        )
        g.rect(17, y - 10, 14, 3, 4)
        g.ring(24, y + 1, 5, 5, 4, 2)
        g.dot(24, y + 1, 5)
      },
    ],
    [
      'feather',
      '羽毛',
      (g, t) => {
        const x = 15 + 9 * sin(TAU * t)
        g.line(x, 39, x + 18, 8, 4)
        loop(10, (i) => {
          const h = 9 * peak(i / 10)
          g.line(x + 3 + i * 1.4, 34 - i * 2.4, x + 3 + i * 1.4 - h, 34 - i * 2.4 - h, 3, 2)
          g.line(x + 3 + i * 1.4, 34 - i * 2.4, x + 3 + i * 1.4 + h, 34 - i * 2.4, 5, 2)
        })
      },
      '铂金',
    ],
    [
      'magnet-pick',
      '吸附',
      (g, t) => {
        for (let i = 0; i < 6; i++) {
          const a = (i * TAU) / 6,
            r = 20 * (1 - t)
          g.disk(24 + r * cos(a), 24 + r * sin(a), 3, 3)
          g.dot(24 + r * cos(a), 24 + r * sin(a), 5)
        }
        g.spark(24, 24, 7 * t)
      },
    ],
    [
      'gift',
      '礼盒',
      (g, t) => {
        const y = 15 + 3 * sin(t * TAU * 2)
        g.rect(12, 21, 24, 18, 3)
        g.rect(10, y, 28, 6, 4)
        g.rect(22, y, 5, 39 - y, 6)
        for (const d of [-1, 1]) g.ring(24 + d * 5, y - 3, 5, 3, 6, 2)
      },
      '樱桃',
    ],
    [
      'battery',
      '电池',
      (g, t) => {
        g.rect(14, 8, 20, 33, 2)
        g.rect(19, 4, 10, 4, 3)
        g.rect(16, 10, 16, 29, 1)
        loop(1 + floor(t * 5), (i) => g.rect(18, 33 - 5 * i, 12, 4, 3 + (i % 2)))
        g.line(18, 35 - 25 * t, 29, 35 - 25 * t, 5)
      },
      '林间',
    ],
    [
      'apple',
      '苹果',
      (g, t) => {
        const y = 27 + 4 * sin(TAU * t)
        g.line(24, y - 6, 21, y - 17, 1, 2)
        g.oval(28, y - 14, 5, 2, 6)
        g.oval(19, y, 8, 11, 3)
        g.oval(29, y, 8, 11, 3)
        g.oval(17, y - 5, 2, 3, 5)
      },
      '樱桃',
    ],
  ])
  group('机械', '铂金', [
    [
      'bot',
      '小机器人',
      (g, t) => {
        g.rect(9, 15, 30, 22, 3)
        g.rect(12, 18, 24, 13, 1)
        g.rect(18, 23, 4, 1 + 6 * wave(t), 6)
        g.rect(27, 23, 4, 1 + 6 * wave(t), 6)
        g.line(24, 14, 24, 8, 4)
        g.disk(24, 7, 3, 3 + floor(2.9 * wave(3 * t)))
      },
    ],
    [
      'fan',
      '风扇',
      (g, t) => {
        g.ring(24, 24, 20, 20, 2, 2)
        loop(4, (i, p) => {
          const a = (p + t) * TAU
          g.poly(
            [
              [24, 24],
              [24 + 16 * cos(a), 24 + 16 * sin(a)],
              [24 + 14 * cos(a + 0.8), 24 + 14 * sin(a + 0.8)],
            ],
            3 + (i % 2),
          )
        })
        g.disk(24, 24, 4, 5)
      },
    ],
    [
      'piston',
      '活塞',
      (g, t) => {
        const y = 20 + 16 * wave(t)
        g.rect(14, 5, 20, 7, 2)
        g.rect(20, 12, 8, y - 12, 4)
        g.rect(11, y, 26, 6, 3)
        g.rect(6, 42, 36, 3, 2)
        if (y > 34) g.spark(35, 41, 4)
      },
    ],
    [
      'conveyor',
      '传送带',
      (g, t) => {
        g.rect(4, 29, 40, 8, 2)
        g.rect(4, 29, 40, 2, 4)
        for (let i = 0; i < 5; i++) g.ring(6 + 36 * cycle(t + i / 5), 34, 2, 2, 3)
        g.rect(4 + 29 * t, 18, 11, 11, 6)
        g.rect(8 + 29 * t, 18, 2, 11, 5)
      },
    ],
    [
      'drill',
      '钻头',
      (g, t) => {
        g.rect(14, 5, 20, 12, 2)
        g.rect(17, 7, 14, 7, 4)
        loop(21, (i) => {
          const w = 8 - i * 0.35
          g.line(24 - w, 17 + i, 24 + w, 17 + i, 2 + floor(cycle(i * 0.15 + t * 3) * 3))
        })
        g.burst(24, 38, t, 10, 12, 4, 6)
      },
    ],
    [
      'turbine',
      '涡轮',
      (g, t) => {
        g.disk(24, 24, 20, 1)
        g.ring(24, 24, 18, 18, 4)
        loop(12, (i, p) => {
          const a = (t + p) * TAU
          g.line(
            24 + 6 * cos(a),
            24 + 6 * sin(a),
            24 + 16 * cos(a + 0.5),
            24 + 16 * sin(a + 0.5),
            3 + (i % 2),
            2,
          )
        })
        g.disk(24, 24, 5, 6)
        g.spark(24 + 11 * cos(TAU * t), 24 + 11 * sin(TAU * t), 2, 5)
      },
    ],
    [
      'lamp-post',
      '路灯',
      (g, t, f) => {
        g.line(14, 42, 14, 12, 1, 3)
        g.path(
          [
            [14, 14],
            [20, 8],
            [31, 8],
            [31, 12],
          ],
          3,
          2,
        )
        g.rect(23, 12, 16, 4, 2)
        g.rect(26, 16, 10, 2, 4)
        g.oval(31, 39, 9 + 3 * wave(t), 2, 3)
        loop(8, (i) => g.dot(24 + 14 * g.random(i), 22 + cycle(t + g.random(i)) * 14, 5))
      },
      '柠檬',
    ],
    [
      'traffic',
      '信号灯',
      (g, t) => {
        g.rect(15, 3, 18, 39, 1)
        loop(3, (i) => g.disk(24, 10 + 12 * i, 5, floor(3 * t) === i ? [6, 4, 3][i] : 2))
        g.spark(24, 10 + 12 * floor(3 * t), 3 * wave(3 * t))
      },
      '林间',
    ],
    [
      'wheel',
      '车轮',
      (g, t) => {
        g.ring(24, 24, 16, 16, 1, 6)
        g.ring(24, 24, 13, 13, 3, 2)
        loop(7, (i, p) => g.ray(24, 24, (p + t) * TAU, 0, 13, 4, 2))
        g.disk(24, 24, 4, 2)
        g.spark(24, 24, 2)
      },
    ],
    [
      'clockwork',
      '联动齿轮',
      (g, t) => {
        g.star(16, 18, 13, 8, TAU * t, 3, 0.76)
        g.disk(16, 18, 5, 1)
        g.star(32, 31, 10, 6, -TAU * t, 4, 0.72)
        g.disk(32, 31, 3, 1)
        g.dot(16 + 7 * cos(TAU * t), 18 + 7 * sin(TAU * t), 5)
      },
      '柠檬',
    ],
    [
      'lift',
      '升降机',
      (g, t) => {
        g.line(10, 4, 10, 44, 3)
        g.line(37, 4, 37, 44, 3)
        const y = 7 + 24 * wave(t)
        g.rect(9, y + 7, 30, 5, 2)
        g.rect(20, y - 1, 8, 8, 6)
        g.line(14, 3, 14, y + 7, 4)
        g.line(33, 3, 33, y + 7, 4)
      },
    ],
    [
      'satdish',
      '接收器',
      (g, t) => {
        g.rect(15, 39, 18, 4, 2)
        g.line(24, 40, 24, 26, 3, 3)
        g.arc(24, 19, 14, 14, -0.3, 2.9, 4, 3)
        g.line(24, 30, 20, 13, 3)
        g.disk(20, 13, 3, 6)
        g.arc(20, 13, 12 * t, 12 * t, 3.5, 5.5, 5)
      },
    ],
    [
      'ship',
      '小飞船',
      (g, t) => {
        const x = 24 + 4 * sin(TAU * t)
        g.poly(
          [
            [x, 6],
            [x - 14, 35],
            [x, 30],
            [x + 14, 35],
          ],
          4,
        )
        g.poly(
          [
            [x, 12],
            [x - 4, 26],
            [x + 4, 26],
          ],
          2,
        )
        for (const d of [-1, 1]) g.diamond(x + d * 6, 35, 3, 4 + 5 * wave(4 * t), 6)
      },
    ],
    [
      'teleport',
      '像素重组',
      (g, t) => {
        loop(64, (i) => {
          const u = ease(cycle(t + i * 0.001))
          const x0 = 48 * g.random(i),
            y0 = 48 * g.random(140 + i)
          g.rect(x0 + (12 + (i % 8) * 3 - x0) * u, y0 + (12 + floor(i / 8) * 3 - y0) * u, 2, 2, 2 + (i % 4))
        })
      },
      '海盐',
    ],
    [
      'equal-door',
      '舱门',
      (g, t) => {
        const w = 4 + 14 * wave(t)
        g.rect(5, 7, 38, 35, 1)
        for (const d of [-1, 1]) {
          const x = d < 0 ? 6 : 42 - w
          g.rect(x, 8, w, 33, 3)
          g.rect(x + 1, 11, w - 2, 2, 4)
          g.rect(x + w / 2, 23, 2, 6, 6)
        }
      },
    ],
    [
      'printer',
      '打印机',
      (g, t) => {
        g.rect(9, 11, 30, 20, 2)
        g.rect(15, 5, 18, 10, 4)
        g.rect(12, 25, 24, 4, 1)
        g.rect(14, 27, 20, 16 * t, 5)
        loop(floor(4 * t), (i) => g.line(17, 29 + i * 4, 30, 29 + i * 4, 2))
        g.dot(34, 18, 6)
      },
    ],
  ])
}
