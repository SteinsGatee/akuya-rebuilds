// A tiny indexed, integer-pixel drawing context. Color 0 means transparent.
export const SIZE = 48
export const TAU = Math.PI * 2
export const { sin, cos, abs, floor, sqrt, min, max, pow } = Math
export const cycle = (t) => t - floor(t)
export const wave = (t) => 0.5 - 0.5 * cos(TAU * t)
export const ease = (t) => 1 - (1 - t) ** 3
export const peak = (t) => sin(Math.PI * t)
export const clamp = (t) => max(0, min(t, 1))
export const loop = (count, fn) => {
  for (let i = 0; i < count; i++) fn(i, i / count)
}

export function raster(seed = 1) {
  const pixels = new Uint8Array(SIZE * SIZE)
  const round = Math.round

  // Noise is indexed so visiting frames backwards produces exactly the same picture.
  function random(index) {
    let x = Math.imul(index + seed * 293, 0x9e3779b9)
    x ^= x >>> 16
    x = Math.imul(x, 0x21f0aaad)
    x ^= x >>> 15
    return (x >>> 0) / 4294967296
  }

  function dot(x, y, color = 5) {
    x = round(x)
    y = round(y)
    if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) pixels[y * SIZE + x] = color
  }

  function rect(x, y, w, h, color) {
    x = round(x)
    y = round(y)
    const left = max(0, x),
      right = min(SIZE, x + round(w))
    if (left >= right) return
    for (let j = max(0, y); j < min(SIZE, y + round(h)); j++)
      pixels.fill(color, j * SIZE + left, j * SIZE + right)
  }

  function line(x, y, endX, endY, color, width = 1) {
    const count = max(1, Math.ceil(max(abs(endX - x), abs(endY - y))))
    const d = floor(width / 2)
    for (let i = 0; i <= count; i++) {
      const a = x + (i * (endX - x)) / count,
        b = y + (i * (endY - y)) / count
      if (width === 1) dot(a, b, color)
      else rect(a - d, b - d, width, width, color)
    }
  }

  function path(points, color, width) {
    for (let i = 1; i < points.length; i++) line(...points[i - 1], ...points[i], color, width)
  }

  function poly(points, color) {
    const yy = points.map((p) => p[1])
    for (let y = max(0, Math.ceil(min(...yy))); y <= min(SIZE - 1, max(...yy)); y++) {
      const xs = []
      for (let i = 0; i < points.length; i++) {
        const [a, b] = points[i],
          [c, d] = points[(i + 1) % points.length]
        if ((b <= y && d > y) || (d <= y && b > y)) xs.push(a + ((y - b) * (c - a)) / (d - b))
      }
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2)
        rect(Math.ceil(xs[i]), y, floor(xs[i + 1]) - Math.ceil(xs[i]) + 1, 1, color)
    }
    path([...points, points[0]], color)
  }

  function oval(x, y, rx, ry, color) {
    rx = round(rx)
    ry = round(ry)
    if (rx < 0 || ry < 0) return
    for (let j = -ry; j <= ry; j++) {
      const hw = round(rx * sqrt(max(0, 1 - (j / (ry + 0.15)) ** 2)))
      rect(x - hw, y + j, hw * 2 + 1, 1, color)
    }
  }
  const disk = (x, y, radius, color) => oval(x, y, radius, radius, color)

  function arc(x, y, rx, ry, a, b, color, width = 1) {
    const count = max(3, Math.ceil(max(rx, ry) * abs(b - a) * 1.15))
    let px = x + rx * cos(a),
      py = y + ry * sin(a)
    for (let i = 1; i <= count; i++) {
      const theta = a + ((b - a) * i) / count
      const nx = x + rx * cos(theta),
        ny = y + ry * sin(theta)
      line(px, py, nx, ny, color, width)
      px = nx
      py = ny
    }
  }
  const ring = (x, y, rx, ry, color, width) => arc(x, y, rx, ry, 0, TAU, color, width)

  function ray(x, y, angle, from, to, color, width) {
    const dx = cos(angle),
      dy = sin(angle)
    line(x + dx * from, y + dy * from, x + dx * to, y + dy * to, color, width)
  }

  function spark(x, y, r, color = 5) {
    if (r < 0.5) return
    line(x - r, y, x + r, y, color)
    line(x, y - r, x, y + r, color)
    if (r >= 3) {
      disk(x, y, 1.5, color)
      dot(x, y, 5)
    }
  }

  function star(x, y, r, points, angle, color, inner = 0.53) {
    const shape = []
    loop(points * 2, (i, p) => {
      const a = angle + p * TAU
      const radius = r * (i % 2 === 0 ? 1 : inner)
      shape.push([x + cos(a) * radius, y + sin(a) * radius])
    })
    poly(shape, color)
  }

  function diamond(x, y, rx, ry, color) {
    poly(
      [
        [x, y - ry],
        [x + rx, y],
        [x, y + ry],
        [x - rx, y],
      ],
      color,
    )
  }

  function burst(x, y, t, count, distance, color, gravity = 0) {
    loop(count, (i) => {
      const a = random(i) * TAU
      const r = distance * (0.5 + random(i + 93) * 0.5) * ease(t)
      const dx = cos(a) * r,
        dy = sin(a) * r + gravity * t * t
      line(x + dx * (0.7 + t * 0.3), y + dy * (0.7 + t * 0.3), x + dx, y + dy, color - (i % 2))
    })
  }

  function bolt(x, y, x2, y2, tick, color = 5, width = 1, amp = 5) {
    const points = [[x, y]]
    for (let i = 1; i < 8; i++) {
      const jitter = (random(i + 19 * tick) - 0.5) * amp * 2
      points.push([
        x + ((x2 - x) * i) / 8 + jitter * sin(Math.atan2(y2 - y, x2 - x)),
        y + ((y2 - y) * i) / 8 - jitter * cos(Math.atan2(y2 - y, x2 - x)),
      ])
    }
    path([...points, [x2, y2]], color, width)
  }

  return {
    pixels,
    random,
    dot,
    rect,
    line,
    path,
    poly,
    oval,
    disk,
    arc,
    ring,
    ray,
    spark,
    star,
    diamond,
    burst,
    bolt,
  }
}
