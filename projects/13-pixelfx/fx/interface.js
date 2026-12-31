import { TAU, sin, cos, abs, floor, cycle, wave, peak, loop, ease, clamp, max, min } from '../raster.js'

function face(g, x, y, c = 4) {
  g.disk(x, y, 15, 2)
  g.disk(x, y - 1, 14, c)
}
function eyes(g, x, y) {
  for (const d of [-1, 1]) g.oval(x + 6 * d, y - 3, 1, 2, 1)
}
function smile(g, x, y) {
  g.arc(x, y, 6, 5, 0, Math.PI, 1, 2)
}
function actor(g, x, y, c, stride = 0, lean = 0) {
  g.oval(x, y + 1, 6, 1, 1)
  for (const d of [-1, 1]) {
    g.line(x, y - 6, x + d * (2 + stride), y, c, 2)
    g.line(x + lean, y - 9, x + d * 5 + lean, y - 7 + d * stride, c, 2)
  }
  g.rect(x - 3 + lean, y - 11, 7, 7, c)
  g.rect(x - 4 + lean, y - 18, 9, 8, c)
  g.rect(x - 3 + lean, y - 16, 7, 3, 1)
  g.dot(x + 2 + lean, y - 15, 5)
  g.rect(x - 4 + lean, y - 11, 9, 2, 6)
  g.line(x - 4 + lean, y - 11, x - 9 + lean, y - 12 + stride, 6, 2)
}

export function interfaceFx(group) {
  group('表情', '柠檬', [
    [
      'happy',
      '大笑',
      (g, t) => {
        const y = 24 + 3 * wave(t)
        face(g, 24, y)
        eyes(g, 24, y)
        g.oval(24, y + 5, 6, 1 + 4 * wave(2 * t), 1)
        g.oval(24, y + 7, 3, 1, 6)
      },
    ],
    [
      'wink',
      '眨眼',
      (g, t) => {
        face(g, 24, 24)
        g.oval(18, 21, 1, 2, 1)
        g.oval(30, 21, 3 - 2 * wave(t), 2 * wave(t), 1)
        smile(g, 24, 26)
        g.spark(39, 14, 5 * (1 - wave(t)))
      },
    ],
    [
      'sad',
      '眼泪',
      (g, t) => {
        face(g, 24, 24)
        eyes(g, 24, 24)
        g.arc(24, 33, 5, 4, Math.PI, TAU, 1, 2)
        for (const d of [-1, 1]) g.oval(24 + d * 7, 24 + 20 * cycle(t + d * 0.25), 2, 3, 6)
      },
      '海盐',
    ],
    [
      'angry',
      '生气',
      (g, t) => {
        const x = 22 + 4 * wave(4 * t)
        face(g, x, 24, 3)
        eyes(g, x, 24)
        for (const d of [-1, 1]) g.line(x + d * 2, 21, x + d * 10, 16, 1, 2)
        g.rect(x - 5, 29, 11, 2, 1)
        g.star(x + 12, 11, 6, 4, t * TAU, 5)
      },
      '熔岩',
    ],
    [
      'wow',
      '吃惊',
      (g, t) => {
        face(g, 24, 24)
        for (const x of [18, 30]) {
          g.disk(x, 20, 4, 5)
          g.disk(x + sin(TAU * t), 20 + cos(TAU * t), 2, 1)
        }
        for (const d of [-1, 1]) g.ray(24, 24, -1.57 + d * 0.55, 18, 20 + 4 * wave(t), 5, 2)
        g.oval(24, 30, 2 + 2 * wave(t), 3 + 2 * wave(t), 1)
      },
    ],
    [
      'sleepy',
      '犯困',
      (g, t) => {
        face(g, 22, 27)
        for (const x of [16, 28]) g.line(x - 2, 24, x + 2, 24, 1, 2)
        g.oval(22, 31, 3, 1 + 2 * wave(t), 1)
        const y = 12 - 8 * t
        g.path(
          [
            [32, y],
            [40, y],
            [32, y + 7],
            [40, y + 7],
          ],
          5,
          2,
        )
      },
      '极光',
    ],
    [
      'dizzy',
      '晕眩',
      (g, t) => {
        face(g, 24, 25)
        for (const x of [18, 30])
          loop(19, (i, p) => g.dot(x + 4 * p * cos(p * 12 + TAU * t), 21 + 4 * p * sin(p * 12 + TAU * t), 1))
        g.line(20, 31, 28, 30, 1, 2)
        g.star(24 + 14 * sin(TAU * t), 8, 4, 5, t * TAU, 5)
      },
    ],
    [
      'shy',
      '脸红',
      (g, t) => {
        face(g, 24, 24)
        eyes(g, 24, 24)
        for (const d of [-1, 1]) g.oval(24 + d * 9, 26, 1 + 3 * wave(t), 2, 3)
        g.line(22, 30, 26, 30, 1)
        g.oval(35 + 2 * sin(TAU * t), 11 + 4 * wave(t), 1, 2, 5)
      },
      '樱桃',
    ],
    [
      'cool',
      '墨镜',
      (g, t) => {
        face(g, 24, 24)
        smile(g, 24, 26)
        g.line(11, 18, 37, 18, 1, 2)
        for (const x of [17, 30]) g.rect(x - 5, 18, 10, 7, 1)
        g.line(13 + 19 * t, 24, 17 + 19 * t, 18, 5)
      },
    ],
    [
      'starry',
      '崇拜',
      (g, t) => {
        face(g, 24, 24)
        smile(g, 24, 26)
        for (const x of [17, 31]) g.star(x, 20, 5, 5, t * TAU, 1)
      },
    ],
    [
      'speech',
      '有话说',
      (g, t) => {
        g.rect(5, 11, 38, 23, 4)
        g.poly(
          [
            [12, 33],
            [12, 40],
            [21, 33],
          ],
          4,
        )
        for (const x of [14, 24, 34]) g.disk(x, 23 - 4 * wave(t + x * 0.025), 2, 1)
      },
      '海盐',
    ],
    [
      'question',
      '问号',
      (g, t) => {
        const y = 16 + 4 * wave(t)
        g.arc(24, y, 8, 8, Math.PI, TAU + 1.57, 4, 4)
        g.line(24, y + 7, 24, y + 12, 4, 4)
        g.disk(24, y + 18, 2, 5)
      },
      '极光',
    ],
    [
      'alert',
      '警报',
      (g, t) => {
        g.poly(
          [
            [24, 5],
            [4, 40],
            [44, 40],
          ],
          2 + floor(2.99 * wave(2 * t)),
        )
        g.rect(22, 16, 5, 13, 1)
        g.disk(24, 34, 2, 1)
        for (const d of [-1, 1]) g.ray(24, 26, -1.57 + d, 18, 19 + 6 * wave(t), 5, 2)
      },
      '熔岩',
    ],
    [
      'check',
      '通过',
      (g, t) => {
        g.ring(24, 24, 18, 18, 2, 2)
        const a = clamp(3 * t),
          b = clamp((t - 0.34) * 2)
        g.line(12, 24, 12 + 8 * a, 24 + 8 * a, 4, 4)
        if (b > 0) g.line(20, 32, 20 + 16 * b, 32 - 17 * b, 4, 4)
      },
      '林间',
    ],
    [
      'fail',
      '失败',
      (g, t) => {
        const x = 24 + 3 * sin(t * TAU * 4) * (1 - t)
        g.ring(x, 24, 17, 17, 2, 2)
        for (const d of [-1, 1]) g.line(x - 9, 24 + 9 * d, x + 9, 24 - 9 * d, 4, 4)
      },
      '樱桃',
    ],
    [
      'trophy',
      '勋章',
      (g, t) => {
        g.poly(
          [
            [13, 8],
            [21, 8],
            [30, 24],
            [22, 24],
          ],
          3,
        )
        g.poly(
          [
            [27, 8],
            [35, 8],
            [26, 24],
            [18, 24],
          ],
          2,
        )
        g.disk(24, 30, 11, 3)
        g.disk(24, 29, 9, 4)
        g.star(24, 29, 7, 5, -1.57, 2)
        g.spark(32, 23, 5 * wave(t))
      },
    ],
  ])
  group('转场', '极光', [
    [
      'iris',
      '圆形开幕',
      (g, t) => {
        g.rect(0, 0, 48, 48, 1)
        g.disk(24, 24, 35 * t, 0)
        g.ring(24, 24, 35 * t, 35 * t, 4)
      },
    ],
    [
      'slats',
      '百叶窗',
      (g, t) =>
        loop(8, (i) => {
          const height = 6 * clamp(t * 1.4 - i * 0.06)
          g.rect(0, i * 6, 48, height, 2 + (i % 3))
          g.rect(0, i * 6 + height, 48, 1, 5)
        }),
    ],
    [
      'curtain',
      '双侧帷幕',
      (g, t) => {
        const w = 24 * ease(t)
        g.rect(0, 0, w, 48, 2)
        g.rect(48 - w, 0, w, 48, 2)
        g.line(w, 0, w, 48, 4)
        g.line(47 - w, 0, 47 - w, 48, 4)
      },
      '樱桃',
    ],
    [
      'checker',
      '棋盘擦除',
      (g, t) =>
        loop(36, (i) => {
          const r = 4 * clamp(t * 1.5 - 0.5 * ((i + floor(i / 6)) % 2))
          g.rect(4 + (i % 6) * 8 - r, 4 + floor(i / 6) * 8 - r, 2 * r, 2 * r, 2 + (i % 2))
        }),
    ],
    ['stair', '阶梯', (g, t) => loop(8, (i) => g.rect(0, i * 6, 90 * t - i * 6, 6, 2 + (i % 3)))],
    [
      'flood',
      '涨潮',
      (g, t) =>
        loop(48, (i) => {
          const y = 48 - 48 * t + 4 * sin(0.25 * i + TAU * t)
          g.rect(i, y, 1, 50, 2)
          g.rect(i, y, 1, 2, 4)
        }),
      '海盐',
    ],
    [
      'spiral',
      '盘旋',
      (g, t) =>
        loop(floor(300 * t) + 1, (i, p) => {
          const a = i * 0.09
          g.disk(24 + cos(a) * i * 0.102, 24 + sin(a) * i * 0.102, 4, 2 + (floor(i / 24) % 3))
        }),
    ],
    [
      'split',
      '横向分块',
      (g, t) =>
        loop(6, (i) => {
          const w = 48 * t
          g.rect(i % 2 ? 0 : 48 - w, i * 8, w, 8, 2 + (i % 3))
        }),
    ],
    [
      'dissolve',
      '随机溶解',
      (g, t) =>
        loop(576, (i) => {
          if (g.random(i) < t) g.rect((i % 24) * 2, floor(i / 24) * 2, 2, 2, 2 + floor(3 * g.random(i + 88)))
        }),
    ],
    [
      'mosaic',
      '马赛克',
      (g, t) =>
        loop(100, (i) => {
          const x = (i % 10) * 5,
            y = floor(i / 10) * 5,
            r = 3 * clamp(3 * t - 2 * g.random(i))
          g.rect(x + 2 - r, y + 2 - r, r * 2, r * 2, 2 + (i % 3))
        }),
    ],
    [
      'scanout',
      '电视关机',
      (g, t) => {
        const h = 24 * max(0, 1 - t * 1.6),
          w = 24 * min(1, 3 * (1 - t))
        g.rect(24 - w, 24 - h, w * 2, 2 * h + 1, 2)
        g.line(24 - w, 24, 24 + w, 24, 5)
        g.spark(24, 24, 4 * t)
      },
      '海盐',
    ],
    [
      'diamonds',
      '菱形阵',
      (g, t) => loop(25, (i) => g.diamond(12 * (i % 5), 12 * floor(i / 5), 13 * t, 13 * t, 2 + (i % 3))),
    ],
    [
      'radial',
      '时钟擦除',
      (g, t) => {
        loop(1 + floor(220 * t), (i) => g.ray(24, 24, TAU * (i / 220 - 0.25), 0, 35, 2, 2))
        g.ray(24, 24, TAU * (t - 0.25), 0, 35, 5)
      },
    ],
    [
      'drips',
      '滴墨',
      (g, t) =>
        loop(12, (i) => {
          const h = 62 * t - 13 * g.random(i)
          g.rect(i * 4, 0, 4, h, 1)
          g.disk(i * 4 + 2, h, 2, 2)
        }),
    ],
    [
      'slash-wipe',
      '斜切',
      (g, t) =>
        loop(48, (i) => {
          const x = 96 * t - i
          g.rect(0, i, x, 1, 2)
          g.rect(x, i, 4, 1, 4)
        }),
      '柠檬',
    ],
    ['star-wipe', '星形转场', (g, t) => g.star(24, 24, 73 * t, 5, t * 1.3, 3, 0.47), '柠檬'],
  ])
  // A 24-frame performance. The actor anticipates, commits and returns to rest.
  group('身法', '海盐', [
    [
      'dash',
      '突进',
      (g, t) => {
        const x = 10 + 29 * ease(t)
        loop(4, (i) => g.line(x - 29, 18 + 4 * i, x - 7, 18 + 4 * i, 2 + (i % 3)))
        actor(g, x, 34, 4, 2, 2)
      },
    ],
    [
      'leap',
      '腾空',
      (g, t) => {
        const y = 39 - 18 * peak(t)
        g.oval(24, 40, 8 - 5 * peak(t), 1, 2)
        actor(g, 24, y, 4, 2 * peak(t))
      },
    ],
    [
      'blink',
      '闪现',
      (g, t) => {
        const x = t < 0.5 ? 11 : 37
        if (abs(t - 0.5) > 0.09) actor(g, x, 34, 4)
        g.burst(x, 24, cycle(2 * t), 16, 15, 5)
      },
      '极光',
    ],
    [
      'run',
      '疾跑',
      (g, t) => {
        actor(g, 24, 33 + 2 * wave(2 * t), 4, 3 * sin(TAU * t), 2)
        loop(5, (i) => g.line(44 - 42 * cycle(t + i * 0.2), 38, 48 - 42 * cycle(t + i * 0.2), 38, 2))
      },
    ],
    [
      'guard',
      '格挡',
      (g, t) => {
        actor(g, 18, 35, 4, 1, 1)
        g.arc(21, 25, 11 + 6 * wave(t), 15, -1.3, 1.3, 4, 3)
        g.spark(36, 24, 5 * wave(t))
      },
    ],
    [
      'caster',
      '施法',
      (g, t) => {
        actor(g, 15, 36, 3, 1)
        g.line(21, 32, 24, 17, 4, 2)
        g.star(24 + 18 * t, 15 - 6 * peak(t), 3 + 4 * peak(t), 5, t * TAU, 5)
      },
      '极光',
    ],
    [
      'slam',
      '落地震波',
      (g, t) => {
        actor(g, 24, 17 + 20 * clamp(2 * t), 4, peak(t) * 2)
        if (t > 0.5) g.ring(24, 38, (t - 0.5) * 46, (t - 0.5) * 12, 5, 2)
      },
      '熔岩',
    ],
    [
      'archer',
      '射箭',
      (g, t) => {
        actor(g, 13, 35, 4, 1)
        g.arc(20, 25, 6, 12, -1.5, 1.5, 3, 2)
        const x = 25 - 6 * min(1, t * 2) + 25 * clamp(2 * t - 1)
        g.line(x - 7, 25, x, 25, 4)
        g.diamond(x, 25, 3, 2, 5)
      },
      '柠檬',
    ],
    [
      'dodge',
      '侧闪',
      (g, t) => {
        actor(g, 24 + 11 * peak(t), 35, 3, 2, -3 * peak(t))
        g.line(7 + 27 * t, 2, 12 + 27 * t, 38, 4, 2)
      },
    ],
    [
      'swordplay',
      '挥剑',
      (g, t) => {
        actor(g, 15 + 6 * peak(t), 36, 4, 1)
        const a = -2 + 3 * ease(t)
        g.arc(24, 23, 17, 17, a - 1, a, 3, 3)
        g.ray(24, 23, a, 0, 17, 5, 2)
      },
      '铂金',
    ],
    [
      'dashkick',
      '飞踢',
      (g, t) => {
        const x = 10 + 24 * t,
          y = 35 - 12 * peak(t)
        actor(g, x, y, 4, 1, -2)
        g.line(x, y - 6, x + 12 * peak(t), y - 8, 5, 3)
        g.spark(x + 13, y - 8, 4 * peak(t))
      },
      '樱桃',
    ],
    [
      'summoner',
      '召星',
      (g, t) => {
        actor(g, 24, 40, 3)
        g.star(24, 13, 5 + 6 * wave(t), 6, t * TAU, 4)
        g.ring(24, 40, 17, 4, 5)
      },
      '极光',
    ],
    [
      'invis',
      '遁形',
      (g, t) => {
        actor(g, 24, 35, 4)
        loop(20, (i) => {
          if (g.random(i) < wave(t)) g.rect(9, 16 + i, 27, 1, 0)
        })
        g.line(15, 35 - 20 * wave(t), 34, 35 - 20 * wave(t), 5)
      },
    ],
    [
      'frost-step',
      '冰行',
      (g, t) => {
        const x = 10 + 29 * t
        loop(6, (i) => {
          if (i * 6 < x) g.diamond(4 + i * 6, 36, 4, 3 + 6 * wave(t + i * 0.2), 3)
        })
        actor(g, x, 33, 5, 1)
      },
    ],
    [
      'levitate',
      '浮空',
      (g, t) => {
        const y = 27 + 5 * wave(t)
        actor(g, 24, y, 4)
        loop(3, (i, p) => g.ring(24, 32 + 10 * cycle(t + p), 8 + i * 3, 2, 2 + i))
      },
      '极光',
    ],
    [
      'heal-self',
      '恢复',
      (g, t) => {
        actor(g, 24, 37, 4)
        loop(3, (i, p) => {
          const x = 12 + i * 12,
            y = 31 - 26 * cycle(t + p)
          g.line(x - 2, y, x + 2, y, 5)
          g.line(x, y - 2, x, y + 2, 5)
        })
      },
      '林间',
    ],
    [
      'stun',
      '眩晕',
      (g, t) => {
        actor(g, 24, 37, 3, 1, 2 * sin(TAU * t))
        loop(3, (i, p) => g.star(24 + 10 * cos((p + t) * TAU), 12 + 3 * sin((p + t) * TAU), 3, 5, t * TAU, 5))
      },
      '柠檬',
    ],
    [
      'duel',
      '对决',
      (g, t) => {
        const d = 13 - 5 * peak(t)
        actor(g, 24 - d, 36, 4, 2)
        actor(g, 24 + d, 36, 3, 1, -1)
        g.star(24, 24, 9 * peak(t), 6, t * TAU, 5)
      },
      '熔岩',
    ],
    [
      'step-in',
      '传送登场',
      (g, t) => {
        actor(g, 24, 36, 4)
        const y = 16 + 21 * ease(t)
        g.rect(8, y, 28, 38 - y, 0)
        g.oval(24, y, 11, 2, 3)
        g.line(15, y, 33, y, 5)
      },
    ],
    [
      'escape',
      '乘气球',
      (g, t) => {
        const y = 44 - 12 * t
        actor(g, 22, y, 3, 1)
        g.line(27, y - 9, 32, y - 19, 5)
        g.oval(32 + 2 * sin(t * TAU), y - 24, 6, 7, 4)
        g.dot(30, y - 27, 5)
      },
      '樱桃',
    ],
  ])
}
