import * as THREE from 'three'
import { mix, smooth } from './timeline.js'

const { sin, cos, PI } = Math
const ink = '#392c35',
  cream = '#fff3d5'
const fur = {
  rabbit: '#fff2da',
  fox: '#e88747',
  bear: '#976047',
  bird: '#568ba1',
  mouse: '#aab3be',
  bot: '#e0b86f',
}

// The 2D cels are rebuilt from joints every frame. Limbs, held objects, mouth,
// ears and scarf animate independently, including when seeking backwards.
function paint(ctx, actor, cue, { time: t, p, shot }) {
  ctx.clearRect(0, 0, 512, 704)
  ctx.save()
  ctx.translate(256, 660)
  ctx.scale(cue.face, 1)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const finish = (fill, stroke, n) => {
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill()
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = n
      ctx.stroke()
    }
  }
  const oval = (x, y, rx, ry, c, edge = ink, n = 7, rot = 0) => {
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, rot, 0, 2 * PI)
    finish(c, edge, n)
  }
  const rect = (x, y, w, h, r, c, edge = ink, n = 7) => {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    finish(c, edge, n)
  }
  const path = (list, fill, stroke = ink, n = 7) => {
    ctx.beginPath()
    ctx.moveTo(...list[0])
    for (const point of list.slice(1)) {
      if (point.length === 2) ctx.lineTo(...point)
      else if (point.length === 4) ctx.quadraticCurveTo(...point)
      else ctx.bezierCurveTo(...point)
    }
    if (fill) ctx.closePath()
    finish(fill, stroke, n)
  }
  const line = (a, b, r, c) => path([a, b], null, c, r)
  const coat = actor.coat,
    kind = actor.kind,
    base = fur[kind]
  const run = cue.action === 'run',
    walking = run || cue.action === 'walk'
  const step = sin(t * (run ? 12 : 7)),
    stride = walking ? step : 0
  const kneel = cue.action === 'kneel' ? sin(p * PI) : 0
  const wave = cue.action === 'wave' ? 1 : 0
  const hold = cue.action === 'offer' || cue.action === 'water' || cue.prop !== 'none'
  const legY = -86 + 28 * kneel + 5 * sin(t * 3) - Math.abs(stride) * (run ? 17 : 9)
  const angle = (run ? 0.14 : 0) + kneel * 0.22
  if (kind === 'fox' || kind === 'mouse') {
    ctx.save()
    ctx.translate(-67, -137)
    ctx.rotate(0.13 * sin(t * 4))
    if (kind === 'fox') {
      path(
        [
          [4, 13],
          [-98, 43, -159, -24, -134, -130],
          [-118, -92, -24, -104, 4, 13],
        ],
        base,
      )
      path(
        [
          [-134, -130],
          [-111, -108, -95, -100, -70, -94],
          [-103, -87],
          [-91, -64],
          [-130, -73],
        ],
        cream,
        null,
      )
    } else
      path(
        [
          [12, 0],
          [-115, 3, -167, -86, -99, -110],
        ],
        null,
        '#be8f89',
        14,
      )
    ctx.restore()
  }
  for (const side of [-1, 1]) {
    const x = side * 42,
      dx = stride * side * (run ? 58 : 39)
    const foot = [x + dx, -12 - Math.max(0, -side * stride) * (run ? 37 : 19)]
    const knee = [x + dx * 0.48 + 10 + kneel * 22, (legY + foot[1]) * 0.5]
    for (const [w, c] of [
      [46, ink],
      [33, side === 1 ? '#64444b' : '#543b46'],
    ]) {
      line([x, legY - 9], knee, w, c)
      line(knee, foot, w, c)
    }
    rect(foot[0] - 22, foot[1] - 20, 67, 32, 14, '#7a4b38', ink, 6)
    line([foot[0] - 13, foot[1] + 4], [foot[0] + 31, foot[1] + 4], 4, '#e4a26a')
  }
  ctx.translate(0, legY)
  ctx.rotate(angle)
  const shoulderY = -129
  const arm = (hand, front) => {
    const sx = front ? 63 : -60
    const knee = [(sx + hand[0]) * 0.5 + (front ? 12 : -13), mix(shoulderY, hand[1], 0.52) + 19]
    for (const [r, c] of [
      [51, ink],
      [37, coat],
    ]) {
      line([sx, shoulderY], knee, r, c)
      line(knee, hand, r, c)
    }
    oval(...hand, 24, 24, base)
  }
  arm([-84 + stride * 41, -37 + 14 * stride], false)
  // Satchel and coat.
  rect(-106, -150, 90, 128, 18, '#9f4933')
  rect(-116, -141, 73, 64, 16, '#d97d43')
  rect(-113, -101, 25, 18, 5, '#ffe29b')
  path(
    [
      [-61, -160],
      [54, -160],
      [87, 0],
      [0, 20, -85, 0],
    ],
    coat,
  )
  path(
    [
      [-73, -39],
      [5, -24, 76, -39],
      [87, 0],
      [-6, 17, -85, 0],
    ],
    '#28152536',
    null,
  )
  path(
    [
      [-48, -152],
      [4, -119, 70, -30],
    ],
    null,
    '#653c35',
    12,
  )
  line([11, -113], [11, -8], 4, ink + '70')
  for (let j = 0; j < 3; j++) oval(26, -90 + 34 * j, 6, 6, '#fbd991', ink, 3)
  const flutter = 12 * sin(t * 5) + 20 * stride
  path(
    [
      [-36, -163],
      [-95, -202, -125, -159 + flutter, -178, -166 + flutter],
      [-160, -138 + flutter],
      [-183, -116 + flutter],
      [-126, -105 + flutter, -90, -152, -35, -125],
    ],
    '#ed5a37',
  )
  rect(-80, -177, 156, 43, 20, '#f7673a')
  path(
    [
      [-58, -148],
      [10, -136, 59, -153],
    ],
    null,
    '#ffb04f',
    6,
  )
  ctx.save()
  ctx.translate(2, -253)
  ctx.rotate(
    -angle * 0.8 + 0.045 * sin(t * 3 + actor.id.length) + (cue.action === 'look' ? -0.26 : kneel * 0.27),
  )
  if (kind === 'rabbit') {
    for (const d of [-1, 1]) {
      const ear = -0.22 * d + 0.064 * sin(3.9 * t + d) + stride * 0.06
      oval(d * 57, -110, 35, 106, base, ink, 7, ear)
      oval(d * 58, -119, 17, 71, '#f7b6a2', null, 0, ear)
    }
  }
  if (kind === 'fox') {
    for (const d of [-1, 1]) {
      path(
        [
          [31 * d, -66],
          [111 * d, -141],
          [107 * d, 9],
        ],
        base,
      )
      path(
        [
          [60 * d, -67],
          [100 * d, -117],
          [93 * d, -49],
        ],
        '#923e32',
        null,
      )
    }
  }
  if (kind === 'mouse' || kind === 'bear') {
    for (const d of [-1, 1]) {
      oval(d * 80, -74, kind === 'mouse' ? 47 : 33, kind === 'mouse' ? 47 : 33, base)
      oval(d * 80, -74, 21, 21, '#edab98', null)
    }
  }
  if (kind === 'bird')
    path(
      [
        [-16, -82],
        [-35, -136],
        [6, -106],
        [28, -132],
        [17, -76],
      ],
      base,
    )
  if (kind === 'bot') {
    rect(-107, -101, 221, 189, 51, base)
    rect(-76, -58, 169, 99, 28, '#203148')
    line([-42, -97], [-52, -132], 10, ink)
    oval(-52, -138, 15, 15, '#f7763c')
  } else {
    oval(0, 0, 116, 97, base)
    if (kind !== 'rabbit') {
      path(
        [
          [-107, -1],
          [-52, -4, -26, 0, 11, 38],
          [45, -6, 99, -9, 112, -7],
          [99, 114, -80, 128, -107, -1],
        ],
        cream,
        null,
      )
    }
  }
  const eyesClosed = (t + actor.id.charCodeAt(actor.id.length - 1) * 0.37) % 2.52 < 0.11
  for (const d of [-1, 1]) {
    const eyeX = 14 + 48 * d
    if (eyesClosed)
      path(
        [
          [eyeX - 10, 0],
          [eyeX, -8, eyeX + 10, 0],
        ],
        null,
        ink,
        6,
      )
    else {
      oval(eyeX, -8, 10, 16, kind === 'bot' ? '#86ffe4' : ink, null)
      oval(eyeX + 3, -13, 3.3, 4.2, '#fff', null)
    }
    if (kind !== 'bot') {
      oval(12 + 71 * d, 22, 18, 9, kind === 'fox' ? '#e45e47' : '#f5a59a', null)
      if (d === -1) for (let j = 0; j < 3; j++) oval(-72 + j * 10, 18 + 4 * (j % 2), 2, 2, '#ffdcac', null)
    }
  }
  if (kind === 'bird')
    path(
      [
        [5, 14],
        [24, 6],
        [48, 18],
        [19, 30],
      ],
      '#ffb637',
      ink,
      4,
    )
  else if (kind !== 'bot') {
    oval(17, 13, 10, 6, kind === 'rabbit' ? '#b2594e' : ink, null)
    if (shot.speaker === actor.id && p > 0.04 && p < 0.91) {
      oval(17, 35, 12, 5 + 10 * Math.abs(sin(t * 14)), ink, null)
      oval(17, 38, 7, 3, '#ee8c7d', null)
    } else
      path(
        [
          [3, 29],
          [17, 40, 32, 27],
        ],
        null,
        ink,
        5,
      )
  }
  // Character-specific hats and insignia.
  if (kind === 'rabbit' || kind === 'fox') {
    ctx.save()
    ctx.translate(-8, -84)
    ctx.rotate(-0.055)
    path(
      [
        [-86, 22],
        [-103, -60, 67, -79, 88, 15],
        [55, 31, -36, 36, -86, 22],
      ],
      coat,
    )
    rect(-78, 1, 178, 27, 12, '#413c49')
    oval(31, 7, 14, 15, '#ffdc77', ink, 4)
    oval(32, 7, 6, 6, coat, null)
    path(
      [
        [36, 21],
        [104, 7, 127, 20],
        [112, 43, 36, 31],
      ],
      coat,
      ink,
      5,
    )
    ctx.restore()
  }
  ctx.restore()

  const y = wave
    ? -219 - 20 * cos(t * 8)
    : cue.action === 'point'
      ? -136
      : hold
        ? -85 - 14 * sin(p * PI)
        : -32 - 16 * stride
  const x = wave
    ? 119 + 33 * sin(t * 8)
    : cue.action === 'point'
      ? 166
      : hold
        ? 95 + 16 * sin(p * PI)
        : 86 - 41 * stride
  arm([x, y], true)
  ctx.save()
  ctx.translate(x + 9, y - 22)
  if (cue.prop === 'parcel') {
    rect(-57, -40, 113, 81, 8, '#cd8247')
    rect(-61, -43, 121, 21, 5, '#e5b067')
    rect(-9, -43, 17, 85, 0, '#cf4536', ink, 4)
    oval(-14, -51, 16, 10, '#f66547', ink, 4, 0.4)
    oval(13, -51, 16, 10, '#f66547', ink, 4, -0.4)
  }
  if (cue.prop === 'letter') {
    ctx.rotate(-0.15)
    rect(-58, -38, 115, 76, 7, cream)
    path(
      [
        [-54, -31],
        [0, 9],
        [52, -31],
      ],
      null,
      '#aa7e62',
      5,
    )
    oval(0, 9, 13, 13, '#e65d3b', ink, 3)
  }
  if (cue.prop === 'lamp') {
    oval(0, -14, 18, 27, null, ink, 7)
    rect(-29, -17, 58, 71, 8, '#e6883f')
    rect(-19, -7, 38, 47, 8, '#ffed94', null)
    rect(-37, -27, 74, 16, 6, ink)
    rect(-37, 44, 74, 16, 5, ink)
  }
  if (cue.prop === 'pot') {
    path(
      [
        [-43, -4],
        [43, -4],
        [32, 54],
        [-33, 54],
      ],
      '#cb6341',
    )
    rect(-49, -12, 98, 21, 5, '#ef975d')
    line([0, -13], [6, -73], 8, '#336543')
    oval(-16, -49, 27, 11, '#73ad56', ink, 4, 0.45)
    oval(25, -65, 24, 11, '#95cb58', ink, 4, -0.55)
  }
  if (cue.prop === 'can') {
    ctx.rotate(0.6 * sin(p * PI))
    oval(-47, -6, 29, 32, null, '#244153', 12)
    path(
      [
        [27, -5],
        [83, -48],
        [93, -33],
        [32, 23],
      ],
      '#8ed3cc',
    )
    rect(-49, -40, 94, 85, 19, '#549a9a')
    rect(-52, -44, 100, 21, 9, '#b8ede5')
    if (cue.action === 'water')
      for (let i = 0; i < 4; i++) {
        const v = (2 * t + i / 4) % 1
        oval(97 + 33 * v + 8 * sin(i), -29 + 118 * v * v, 5, 8, '#82eced', null)
      }
  }
  ctx.restore()
  ctx.restore()
}

export function performer(actor, parent, g) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 704
  const ctx = canvas.getContext('2d')
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.MeshBasicMaterial({ map, alphaTest: 0.32, side: THREE.DoubleSide })
  const height = 2.66 * (actor.scale || 1)
  const root = g.group(parent)
  const plane = g.mesh(
    root,
    new THREE.PlaneGeometry((height * 512) / 704, height),
    material,
    0,
    height * (660 / 704 - 0.5),
    0,
  )
  const shadow = g.ball(
    root,
    0,
    0.013,
    0,
    0.41,
    0.011,
    0.22,
    new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      opacity: 0.22,
      color: '#23172a',
    }),
    12,
  )
  return {
    root,
    pose(cue, state, camera) {
      const { p } = state
      const location = cue.from.map((v, i) => mix(v, cue.to[i], smooth(p)))
      root.position.set(...location)
      plane.rotation.y = Math.atan2(camera.position.x - location[0], camera.position.z - location[2])
      const jump = cue.action === 'jump' ? Math.max(0, 4 * p * (1 - p)) * 0.57 : 0
      plane.position.y = height * (660 / 704 - 0.5) + jump
      shadow.scale.x = 0.42 * (1 - 0.5 * jump) * (actor.scale || 1)
      paint(ctx, actor, cue, state)
      map.needsUpdate = true
    },
  }
}
