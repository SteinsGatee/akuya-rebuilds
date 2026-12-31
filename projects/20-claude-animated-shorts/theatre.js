import * as THREE from 'three'
import { checkStory, sample, mix, smooth, clamp } from './timeline.js'
import { performer } from './cast.js'

const { cos, sin, PI } = Math,
  tau = PI * 2
const lightKit = {
  noon: ['#479ed3', '#fff0bf', '#ddb78b', '#fedfa3', '#e7bb9f', 1.76],
  night: ['#211745', '#af6a9b', '#6b5670', '#ffb469', '#6b5975', 1.14],
  winter: ['#5478a5', '#f5ede4', '#d0e2ec', '#dceaff', '#9faecd', 1.61],
  spring: ['#6fb8c9', '#fff6d9', '#b7a56e', '#ffe5a0', '#dfd8aa', 1.87],
}
const bronze = '#a0663c',
  cream = '#ffdaa0',
  steel = '#284254',
  roof = '#af433c',
  wood = '#724437'
const vec = (values) => new THREE.Vector3(...values)
const color = (value) => new THREE.Color(value)

function sign(parent, g, x, y, z, word, w, h, bg = '#194a56', ink = '#fff1c7') {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 192
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 640, 192)
  ctx.lineWidth = 6
  ctx.strokeStyle = ink
  ctx.strokeRect(13, 12, 614, 168)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = ink
  ctx.font =
    'bold ' + Math.min(107, Math.floor(530 / word.length)) + 'px "Songti SC","Noto Serif CJK SC",serif'
  ctx.fillText(word, 320, 98)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  return g.mesh(parent, new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map }), x, y, z)
}

function setDressing(scene, g, palette, rng) {
  const [top, horizon, ground, key, mist, intensity] = lightKit[palette]
  const night = palette === 'night'
  scene.fog = new THREE.FogExp2(mist, night ? 0.052 : 0.041)
  scene.add(new THREE.HemisphereLight('#fff3e6', '#8391ae', intensity))
  g.place(scene, new THREE.DirectionalLight(key, intensity * 1.12), -6, 9, 5)
  g.place(scene, new THREE.DirectionalLight('#a9d9ff', night ? 0.69 : 1.02), 4, 6, -4)
  const sky = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { top: { value: color(top) }, horizon: { value: color(horizon) } },
    vertexShader:
      'varying vec3 pos;void main(){pos=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 pos;uniform vec3 top,horizon;
      void main(){
        float level=clamp(normalize(pos).y*1.82+.03,0.,1.);
        gl_FragColor=vec4(mix(horizon,top,pow(level,.7)),1.);
        #include <colorspace_fragment>
      }`,
  })
  g.mesh(scene, new THREE.SphereGeometry(64, 32, 16), sky, 0, 0, 0)
  g.box(scene, 0, -0.17, 0, 80, 0.31, 80, ground)
  g.ball(scene, -7, 9, -29, 2.1, 2.1, 2.1, g.solid('#ffedb3', true), 28)
  g.glow(scene, -7, 9, -28, 14, '#ffbf71').material.opacity = 0.58
  for (let i = 0; i < 14; i++) {
    const x = 45 * rng() - 22,
      h = 3 + rng() * 7,
      z = -18 - 9 * rng()
    const mountain = g.cyl(
      scene,
      x,
      h / 2 - 1,
      z,
      0,
      3 + rng() * 5,
      h,
      palette === 'winter' ? '#798ca8' : '#658d86',
      7,
    )
    mountain.rotation.y = i * 0.51
    if (palette === 'winter')
      g.cyl(
        scene,
        x,
        h * 0.83 - 1,
        z,
        0,
        mountain.geometry.parameters.radiusBottom * 0.35,
        h * 0.35 + 0.1,
        '#f7fbff',
        7,
      ).rotation.y = i * 0.51
    if (i % 2 === 0) g.ball(scene, x, h + 1, z - 4, 5, 0.57, 1.6, night ? '#625778' : '#fff3da', 8)
  }
}

function flower(group, g, x, y, z, size, petal = '#ffe7a5') {
  const p = g.group(group, x, y, z)
  p.scale.setScalar(size)
  g.cyl(p, 0, 0.42, 0, 0.027, 0.041, 0.84, '#48743c', 6)
  for (const d of [-1, 1]) {
    const leaf = g.ball(p, 0.12 * d, 0.36 + 0.09 * d, 0, 0.19, 0.062, 0.07, '#62934b', 7)
    leaf.rotation.z = d * 0.55
  }
  for (let i = 0; i < 7; i++) {
    const a = (i * tau) / 7
    const leaf = g.ball(p, 0.14 * cos(a), 0.84 + 0.14 * sin(a), 0, 0.136, 0.068, 0.054, petal, 8)
    leaf.rotation.z = a
  }
  g.ball(p, 0, 0.84, 0.049, 0.122, 0.118, 0.06, '#d47037')
  return p
}

function prop(parent, g, data, rng) {
  const p = g.group(parent, ...data.at)
  const c = data.color
  p.scale.setScalar(data.scale || 1)
  switch (data.kind) {
    case 'cube':
      g.box(p, 0, 0.5, 0, 1, 1, 1, c, 0.065)
      break
    case 'sphere':
      g.ball(p, 0, 0.47, 0, 0.5, 0.5, 0.5, c)
      break
    case 'tree':
      g.cyl(p, 0, 0.65, 0, 0.11, 0.16, 1.36, wood, 7)
      for (let i = 0; i < 3; i++) {
        const r = 0.87 - i * 0.13,
          h = 1.26 + i * 0.48
        g.cyl(p, 0, h, 0, 0, r, 1.45, c, 8).rotation.y = i * 0.41
        g.cyl(p, 0, h + 0.22, 0, 0, r * 0.75, 1.13, '#f2f5f0', 8).rotation.y = i * 0.41
      }
      break
    case 'lamp':
      g.cyl(p, 0, 1.27, 0, 0.044, 0.082, 2.53, c, 10)
      g.cyl(p, 0, 0.14, 0, 0.135, 0.16, 0.28, c, 10)
      g.cyl(p, 0, 2.68, 0, 0.22, 0.143, 0.43, g.solid('#ffd680', true), 6)
      g.cyl(p, 0, 2.98, 0, 0.04, 0.33, 0.21, c, 6)
      g.glow(p, 0, 2.69, 0.22, 1.68, '#ffb650')
      break
    case 'box':
      g.box(p, 0, 0.345, 0, 0.76, 0.69, 0.69, c, 0.04)
      for (const d of [-1, 1]) g.box(p, d * 0.29, 0.34, 0.35, 0.071, 0.68, 0.041, wood)
      g.box(p, 0, 0.34, 0.366, 0.76, 0.075, 0.045, cream).rotation.z = 0.69
      break
    case 'flowers':
      for (let i = 0; i < 5; i++) flower(p, g, rng() - 0.5, 0, rng() * 0.42, 0.46 + 0.46 * rng(), c)
      break
    case 'bench':
      for (const d of [-1, 1]) g.box(p, 0.64 * d, 0.25, 0, 0.091, 0.52, 0.44, steel)
      g.box(p, 0, 0.51, 0, 1.84, 0.115, 0.51, c, 0.032)
      g.box(p, 0, 0.91, -0.21, 1.84, 0.29, 0.113, c, 0.032)
      break
    case 'flag':
      g.cyl(p, 0, 1.3, 0, 0.03, 0.046, 2.68, steel)
      g.box(p, 0.42, 2.28, 0, 0.84, 0.55, 0.035, c)
      g.star(p, 0.43, 2.28, 0.027, 0.147, cream)
      break
    case 'pot':
      g.cyl(p, 0, 0.26, 0, 0.39, 0.28, 0.52, c)
      g.cyl(p, 0, 0.5, 0, 0.42, 0.42, 0.13, c)
      g.cyl(p, 0, 0.568, 0, 0.37, 0.37, 0.022, '#65482e')
      break
  }
  return p
}

function train(parent, g) {
  const root = g.group(parent, 0, 0, -3.83)
  for (const z of [-4.39, -3.28]) g.box(parent, 0, 0.052, z, 52, 0.09, 0.072, steel)
  for (let i = -17; i < 18; i++) g.box(parent, i * 0.6, 0.016, -3.82, 0.22, 0.06, 1.65, wood)
  const wheels = []
  for (let i = 0; i < 4; i++) {
    const p = g.group(root, -4.67 * i, 0.09, 0)
    const c = i === 0 ? '#b6493d' : i % 2 ? '#1f7670' : '#316588'
    g.box(p, 0, 1.07, 0, 4.44, 1.38, 1.52, c, 0.105)
    g.box(p, 0, 1.49, 0, 4.4, 0.98, 1.555, cream, 0.035)
    g.box(p, 0, 2.04, 0, 4.52, 0.31, 1.75, steel, 0.12)
    g.box(p, 0, 1.02, 0.79, 4.34, 0.05, 0.024, '#ffe188')
    g.box(p, 0, 0.535, 0.76, 4.53, 0.16, 0.055, steel)
    for (let j = 0; j < 5; j++) {
      const x = -1.73 + 0.86 * j
      g.box(p, x, 1.51, 0.791, 0.62, 0.715, 0.04, steel, 0.04)
      g.box(p, x, 1.51, 0.82, 0.528, 0.62, 0.018, j % 3 ? g.solid('#ffcb78', true) : '#376782', 0.02)
      g.box(p, x, 1.53, 0.84, 0.023, 0.66, 0.014, steel)
    }
    for (const x of [-1.6, -0.94, 0.94, 1.6]) {
      const w = g.group(p, x, 0.304, 0.66)
      g.cyl(w, 0, 0, 0, 0.33, 0.33, 0.2, steel).rotation.x = PI / 2
      g.cyl(w, 0, 0, 0.11, 0.18, 0.18, 0.04, bronze).rotation.x = PI / 2
      g.box(w, 0, 0, 0.15, 0.34, 0.046, 0.04, cream)
      wheels.push(w)
    }
    if (!i) {
      g.cyl(p, 1.52, 2.45, 0, 0.173, 0.154, 0.63, steel)
      g.cyl(p, 1.52, 2.785, 0, 0.229, 0.229, 0.111, roof)
      g.glow(p, 2.32, 1, 0.52, 1.2, '#ffeb98')
    }
  }
  const vapor = Array.from({ length: 9 }, () => g.ball(root, 0, 0, 0, 1, 1, 1, '#f5e8d9', 8))
  return (state) => {
    const { shot, p, time } = state
    const [start, end] = shot.train || [2.1, 2.1]
    const x = mix(start, end, smooth(p))
    root.position.x = x
    wheels.forEach((w) => (w.rotation.z = -x / 0.33))
    vapor.forEach((v, i) => {
      const u = (time * 0.5 + i / 9) % 1
      v.position.set(1.52 - u * 1.81, 3 + u * 1.62, 0.01)
      v.scale.setScalar(0.1 + 0.31 * sin(PI * u))
    })
  }
}

function station(root, g, rng) {
  for (let i = -9; i <= 9; i++) {
    g.box(root, i * 0.61, -0.059, 0.24, 0.59, 0.11, 5.36, i % 2 ? '#ca9776' : '#dcae84')
  }
  g.box(root, 0, 0.016, -2.07, 18, 0.03, 0.085, '#fae39b')
  for (const x of [-4.48, 4.48]) {
    g.box(root, x, 1.92, -1.94, 0.21, 3.84, 0.21, '#275c68')
    g.rod(root, [x, 2.83, -1.94], [x * 0.72, 3.74, -1.94], 0.072, '#275c68')
    prop(root, g, { kind: 'lamp', at: [x * 0.82, 0, -1.57], color: steel }, rng)
  }
  g.box(root, 0, 3.82, -1.88, 11, 0.18, 0.33, '#285563')
  const clock = g.group(root, 0, 3.23, -1.65)
  g.cyl(clock, 0, 0, 0, 0.48, 0.48, 0.16, steel, 32).rotation.x = PI / 2
  g.cyl(clock, 0, 0, 0.09, 0.397, 0.397, 0.06, cream, 32).rotation.x = PI / 2
  for (let i = 0; i < 12; i++) {
    const a = (i * PI) / 6
    g.ball(clock, 0.34 * cos(a), 0.34 * sin(a), 0.15, 0.018, 0.018, 0.016, steel, 6)
  }
  g.rod(clock, [0, 0, 0.16], [-0.16, 0.12, 0.16], 0.022, steel)
  g.rod(clock, [0, 0, 0.16], [0.13, 0.25, 0.16], 0.018, roof)
  sign(root, g, -1.62, 3.38, -1.83, '松 果 站', 1.95, 0.58)
  sign(root, g, 1.6, 3.38, -1.83, '站 台  2', 1.6, 0.52)
  prop(root, g, { kind: 'box', at: [1.75, 0, -0.94], color: '#9a623d' }, rng)
  prop(root, g, { kind: 'box', at: [2.46, 0, -0.69], color: '#b98754' }, rng)
  prop(root, g, { kind: 'bench', at: [-1.83, 0, -1.13], color: '#8e4b3a' }, rng)
  return train(root, g)
}

function village(root, g, rng) {
  for (let j = 0; j < 7; j++) {
    const p = g.group(root, (j - 3) * 2.58, 0, -5.7 + rng())
    const h = 3 + rng() * 2.44
    const tint = ['#d28c64', '#ba6563', '#406673', '#bd815c'][j % 4]
    g.box(p, 0, h / 2, 0, 2.5, h, 2.4, tint)
    for (const x of [-1.2, 0, 1.2]) g.box(p, x, h / 2, 1.235, 0.09, h, 0.13, wood)
    for (let row = 0; row < 2; row++) {
      for (const x of [-0.6, 0.6]) {
        const y = row ? h - 0.68 : 1.26
        g.box(p, x, y, 1.22, 0.76, 0.912, 0.184, wood)
        g.box(p, x, y, 1.33, 0.631, 0.767, 0.046, g.solid(j % 2 ? '#ffc989' : '#ffe4ab', true))
        g.box(p, x, y, 1.37, 0.057, 0.77, 0.052, wood)
        g.box(p, x, y, 1.37, 0.64, 0.056, 0.052, wood)
      }
    }
    for (const r of [0, 1]) {
      const y = r ? h + 0.1 : 2.16
      g.box(p, 0, y, 0.89, 2.72, 0.178, 1.75, steel).rotation.x = 0.185
      g.box(p, 0, y - 0.16, 1.71, 2.81, 0.11, 0.21, roof)
    }
  }
  for (let i = -9; i < 10; i++) {
    const x = 0.69 * i,
      y = 2.78 + 0.057 * x * x
    if (i > -9) g.rod(root, [x - 0.69, 2.78 + 0.057 * (x - 0.69) ** 2, -2], [x, y, -2], 0.015, steel)
    if (i % 2 === 0) {
      g.cyl(root, x, y - 0.12, -2, 0.016, 0.016, 0.25, steel, 6)
      g.ball(root, x, y - 0.39, -2, 0.175, 0.23, 0.17, g.solid('#ff6b43', true))
      g.cyl(root, x, y - 0.68, -2, 0.065, 0.012, 0.17, cream, 8)
      g.glow(root, x, y - 0.4, -1.76, 1.17, '#ff9850').material.opacity = 0.7
    }
  }
  for (let i = -5; i < 6; i++)
    for (let j = 0; j < 7; j++)
      g.box(
        root,
        i * 0.76 + (j % 2) * 0.38,
        -0.037,
        2.3 - j * 0.58,
        0.75,
        0.046,
        0.565,
        (i + j) % 2 ? '#786577' : '#94796e',
      )
  sign(root, g, -1.13, 2.63, -3.23, '茶 舍', 1.06, 0.44, '#842514')
  sign(root, g, 1.31, 2.88, -3.16, '花 铺', 1.06, 0.46, '#266050')
  prop(root, g, { kind: 'lamp', color: steel, at: [1.54, 0, -0.62] }, rng)
  prop(root, g, { kind: 'box', color: wood, at: [-1.47, 0, -0.97] }, rng)
}

function valley(root, g, rng) {
  for (let i = 0; i < 24; i++) {
    const left = i % 2 ? 1 : -1
    prop(
      root,
      g,
      {
        kind: 'tree',
        color: i % 3 ? '#226365' : '#315769',
        scale: 0.67 + rng() * 1.02,
        at: [left * (2.2 + rng() * 9), 0, 1 - rng() * 15],
      },
      rng,
    )
  }
  for (let i = 0; i < 13; i++) {
    g.ball(
      root,
      (i % 2 ? 1 : -1) * (1.47 + rng() * 4),
      0,
      -3.8 + 4 * rng(),
      1.46,
      0.12 + 0.52 * rng(),
      0.84,
      '#e8f6ff',
    )
  }
  g.box(root, 0, 0.65, -6.33, 21, 0.31, 1.05, '#b9907e')
  for (let x = -10; x < 10; x += 2.7) g.cyl(root, x, 0.246, -6.33, 0.29, 0.47, 1.14, steel, 8)
  for (let x = -10; x < 10; x += 0.5) g.box(root, x, 1.13, -5.9, 0.053, 0.63, 0.054, steel)
  g.box(root, 0, 1.46, -5.9, 21, 0.071, 0.075, steel)
  for (const x of [-1.65, 1.64]) {
    prop(root, g, { kind: 'lamp', color: '#4d5875', scale: 0.79, at: [x, 0, -0.65] }, rng)
  }
}

function greenhouse(root, g, rng) {
  const metal = '#2c655c'
  for (let i = 0; i < 7; i++) {
    const z = 1.5 - 1.62 * i
    for (const side of [-1, 1]) {
      g.box(root, 3.22 * side, 1.38, z, 0.091, 2.76, 0.086, metal)
      g.rod(root, [3.22 * side, 2.74, z], [0, 4.86, z], 0.06, metal)
      if (!i) g.box(root, 3.22 * side, 2.74, -3.27, 0.11, 0.09, 10.3, metal)
    }
    if (!i) g.box(root, 0, 4.85, -3.32, 0.11, 0.08, 10.1, metal)
  }
  for (const side of [-1, 1]) {
    const glass = new THREE.MeshBasicMaterial({
      color: '#aaf8db',
      transparent: true,
      depthWrite: false,
      opacity: 0.18,
      side: THREE.DoubleSide,
    })
    g.mesh(root, new THREE.PlaneGeometry(3.87, 9.9), glass, side * 1.61, 3.82, -3.31).rotation.set(
      -PI / 2,
      side * 0.58,
      0,
    )
    g.box(root, side * 2.44, 0.36, -2.6, 1.48, 0.7, 9.6, wood)
    for (let i = 0; i < 9; i++)
      flower(
        root,
        g,
        side * (1.98 + rng() * 0.74),
        0.74,
        1 - i,
        0.67 + rng(),
        ['#f57751', '#fdd54e', '#f9a6b5'][i % 3],
      )
  }
  for (let i = 0; i < 14; i++)
    g.box(root, 0, -0.053, 3 - 0.75 * i, 3.3, 0.1, 0.74, i % 2 ? '#ce9c68' : '#d7ae79')
  for (let i = 0; i < 15; i++)
    prop(
      root,
      g,
      { kind: 'tree', color: '#3e8559', scale: 0.86 + rng(), at: [-11 + 1.43 * i, 0, -10 - rng() * 3] },
      rng,
    )
  prop(root, g, { kind: 'pot', color: '#bc5938', at: [0, 0, 0.28] }, rng)
  const bloom = flower(root, g, 0, 0.573, 0.28, 1, '#ffcf30')
  return (state) => {
    const [start, end] = state.shot.growth || [0, 0]
    const value = mix(start, end, smooth(state.p))
    bloom.scale.setScalar(Math.max(0.01, value * 2.2))
    bloom.rotation.z = 0.061 * sin(state.time * 2) * value
  }
}

function particles(scene, kind) {
  if (kind === 'clear') return () => {}
  const size = kind === 'rain' ? 0.026 : kind === 'snow' ? 0.048 : 0.066
  const geometry = new THREE.BufferGeometry()
  const points = new Float32Array(240 * 3)
  geometry.setAttribute('position', new THREE.BufferAttribute(points, 3))
  const color = kind === 'petals' ? '#ffaf9f' : kind === 'lights' ? '#fff887' : '#e5f7ff'
  const snow = new THREE.Points(
    geometry,
    new THREE.PointsMaterial({ color, size, transparent: true, opacity: 0.85 }),
  )
  snow.frustumCulled = false
  scene.add(snow)
  const speed = kind === 'lights' ? -0.33 : kind === 'rain' ? 2.2 : 0.58
  return (time) => {
    for (let i = 0; i < 240; i++) {
      points[i * 3] = (((i * 137) % 187) / 187) * 14 - 7 + 0.34 * sin(i + time * 1.4)
      points[i * 3 + 1] = (((i * 0.733 - speed * time) % 6) + 6) % 6
      points[i * 3 + 2] = (((i * 41) % 113) / 113) * 13 - 10
    }
    geometry.attributes.position.needsUpdate = true
  }
}

function disposeGroup(scene) {
  const all = new Set()
  scene.traverse((obj) => {
    obj.geometry?.dispose()
    if (obj.material) all.add(obj.material)
  })
  for (const material of all) {
    material.map?.dispose()
    material.dispose()
  }
  scene.clear()
}

export function createTheatre(canvas, story, { primitives, subtitles }) {
  checkStory(story)
  const w = canvas.width,
    h = canvas.height,
    ctx = canvas.getContext('2d', { alpha: false })
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(w, h, false)
  const camera = new THREE.PerspectiveCamera(45, w / h, 0.05, 125)
  const scene = new THREE.Scene()
  let backdrop, cast, people, animate, snow, decor, source, current
  function build(script, world) {
    disposeGroup(scene)
    current = world
    source = script.cast
    let seed = 1406
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    const g = primitives()
    backdrop = g.group(scene)
    cast = g.group(scene)
    setDressing(backdrop, g, world.light, rng)
    scene.fog = backdrop.fog
    const builders = { station, valley, market: village, house: greenhouse, stage: () => {} }
    animate = builders[world.kind](backdrop, g, rng)
    decor = world.props.map((data) => ({ data, object: prop(backdrop, g, data, rng) }))
    snow = particles(backdrop, world.weather)
    people = new Map(script.cast.map((a) => [a.id, performer(a, cast, g)]))
  }
  function draw(frame, script = story) {
    const state = sample(script, frame)
    const { shot, p, time, camera: pose } = state
    const world = script.scenes.find((s) => s.id === shot.scene)
    if (world !== current || script.cast !== source) build(script, world)
    camera.position.set(...pose.slice(0, 3))
    camera.lookAt(...pose.slice(3, 6))
    camera.fov = pose[6]
    camera.updateProjectionMatrix()
    animate?.(state)
    snow(time)
    for (const { data, object } of decor)
      if (data.to) object.position.lerpVectors(vec(data.at), vec(data.to), smooth(p))
    for (const actor of people.values()) actor.root.visible = false
    for (const role of shot.actors) {
      const actor = people.get(role.id)
      actor.root.visible = true
      actor.pose(role, state, camera)
    }
    if (shot.blur > 0) {
      cast.visible = false
      renderer.render(scene, camera)
      ctx.fillStyle = '#222438'
      ctx.fillRect(0, 0, w, h)
      ctx.filter = 'blur(' + (w / 540) * shot.blur + 'px)'
      ctx.drawImage(renderer.domElement, -3, -3, w + 6, h + 6)
      ctx.filter = 'none'
      cast.visible = true
      backdrop.visible = false
      renderer.render(scene, camera)
      ctx.drawImage(renderer.domElement, 0, 0)
      backdrop.visible = true
    } else {
      renderer.render(scene, camera)
      ctx.drawImage(renderer.domElement, 0, 0)
    }
    subtitles(ctx, state, w, h)
    const edge = clamp((Math.min(p, 1 - p) * shot.seconds) / 0.32)
    if (shot.transition === 'fade' && edge < 1) {
      ctx.fillStyle = 'rgba(26,22,42,' + (1 - smooth(edge)) + ')'
      ctx.fillRect(0, 0, w, h)
    }
    if (shot.transition === 'iris' && edge < 1) {
      ctx.fillStyle = '#151127'
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.arc(w / 2, h / 2, h * 0.61 * smooth(edge), 0, tau)
      ctx.fill('evenodd')
    }
  }
  return {
    draw,
    dispose() {
      disposeGroup(scene)
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
