import * as THREE from 'three'
import { createTheatre } from './theatre.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { checkStory, palettes, sample, clamp, mix, smooth } from './timeline.js'

const { sin, cos, PI } = Math
const tau = 2 * PI
const vec = (...p) => new THREE.Vector3(...p)
const color = (v) => new THREE.Color(v)
const up = vec(0, 1, 0)
function primitives() {
  const materials = new Map()
  const solid = (value, flat = false) => {
    if (value?.isMaterial) return value
    const key = value + String(flat)
    if (!materials.has(key))
      materials.set(
        key,
        flat
          ? new THREE.MeshBasicMaterial({ color: value, fog: false })
          : new THREE.MeshLambertMaterial({ color: value }),
      )
    return materials.get(key)
  }
  function place(parent, obj, x, y, z) {
    obj.position.set(x, y, z)
    parent.add(obj)
    return obj
  }
  const group = (parent, x = 0, y = 0, z = 0) => place(parent, new THREE.Group(), x, y, z)
  const mesh = (p, g, c, x, y, z) => place(p, new THREE.Mesh(g, solid(c)), x, y, z)
  const box = (p, x, y, z, w, h, d, c, r = 0) =>
    mesh(p, r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d), c, x, y, z)
  const cyl = (p, x, y, z, rTop, rBottom, h, c, n = 16) =>
    mesh(p, new THREE.CylinderGeometry(rTop, rBottom, h, n), c, x, y, z)
  function ball(p, x, y, z, rx, ry, rz, c, n = 12) {
    const m = mesh(p, new THREE.SphereGeometry(1, n, Math.max(5, n / 2)), c, x, y, z)
    m.scale.set(rx, ry, rz)
    return m
  }
  function rod(p, from, to, r, c) {
    const v = vec(...to).sub(vec(...from))
    const middle = vec(...from).addScaledVector(v, 0.5)
    const m = cyl(p, ...middle.toArray(), r, r, v.length(), c, 8)
    m.quaternion.setFromUnitVectors(up, v.normalize())
    return m
  }
  function glow(p, x, y, z, size, c) {
    const stamp = document.createElement('canvas')
    stamp.width = stamp.height = 96
    const ctx = stamp.getContext('2d')
    const gradient = ctx.createRadialGradient(48, 48, 0, 48, 48, 48)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.15, 'rgba(255,251,233,.6)')
    gradient.addColorStop(0.45, 'rgba(255,233,180,.13)')
    gradient.addColorStop(1, 'rgba(255,209,122,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 96, 96)
    const m = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(stamp),
        color: c,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
      }),
    )
    m.scale.set(size, size, 1)
    return place(p, m, x, y, z)
  }
  function star(p, x, y, z, r, c) {
    const shape = new THREE.Shape()
    for (let i = 0; i < 10; i++) {
      const a = PI / 2 + (i * PI) / 5,
        rr = i % 2 === 0 ? r : r * 0.48
      if (i === 0) shape.moveTo(rr * cos(a), rr * sin(a))
      else shape.lineTo(rr * cos(a), rr * sin(a))
    }
    shape.closePath()
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: r * 0.21,
      bevelThickness: r * 0.05,
      bevelSize: r * 0.06,
      bevelSegments: 2,
    })
    return mesh(p, geom, c, x, y, z)
  }
  return { solid, place, group, mesh, box, cyl, ball, rod, glow, star }
}

// The ocean is shaded in world coordinates, so camera cuts never reset its waves.
function coast(scene, pal, g, rng) {
  const sky = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { topColor: { value: color(pal.sky) }, horizon: { value: color(pal.horizon) } },
    vertexShader:
      'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 d;uniform vec3 topColor,horizon;
      void main(){
        float v=clamp(normalize(d).y*2.5+.13,0.,1.);
        vec3 tint=mix(horizon,topColor,pow(v,.52));
        gl_FragColor=vec4(tint,1.);
        #include <colorspace_fragment>
      }`,
  })
  g.mesh(scene, new THREE.SphereGeometry(95, 32, 16), sky, 0, 0, 0)
  const sea = new THREE.ShaderMaterial({
    uniforms: {
      t: { value: 0 },
      deep: { value: color(pal.sea) },
      foam: { value: color(pal.foam) },
      mist: { value: color(pal.fog) },
    },
    vertexShader: `uniform float t; varying vec3 w;
      void main(){
        w=(modelMatrix*vec4(position,1.)).xyz;
        w.y+=.05*sin(w.z*1.8+t*1.7)+.025*sin(w.x*3.+t*2.+w.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
      }`,
    fragmentShader: `uniform float t;uniform vec3 deep,foam,mist;varying vec3 w;
      void main(){
        float ridge=sin(w.z*14.+sin(w.x*3.+t)+t*1.8)+sin(w.z*7.-w.x*1.4+t);
        float shore=abs(length(w.xz)-3.73+.18*sin(w.x*4.+t*2.)+.23*sin(w.z*3.-t));
        float crest=smoothstep(1.73,1.96,ridge);
        float highlight=(1.-smoothstep(.12,.4,shore))*.87;
        float glint=pow(max(0.,cos(w.x*1.2+w.z*.19+t*.3)),8.)*.26;
        vec3 c=mix(deep,foam,clamp(.08+crest*(.28+glint)+highlight+(w.y+.42)*1.43,0.,1.));
        vec3 v=normalize(cameraPosition-w);
        c=mix(c,mist,clamp(.7*pow(1.-abs(v.y),4.)+smoothstep(15.,52.,length(w.xz))*.44,0.,.95));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  })
  const water = g.mesh(scene, new THREE.PlaneGeometry(135, 135, 160, 160), sea, 0, -0.42, 0)
  water.rotation.x = -PI / 2
  g.ball(scene, -10, 11, -32, 2.25, 2.25, 2.25, g.solid('#fff4ca', true), 32)
  g.glow(scene, -10, 11, -31, 15, '#ffca86').material.opacity = 0.5
  const stars = []
  for (let i = 0; i < 380; i++) {
    const a = tau * rng(),
      r = 38 + 14 * rng()
    stars.push(cos(a) * r, 5 + rng() * 25, sin(a) * r)
  }
  scene.add(
    new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(stars, 3)),
      new THREE.PointsMaterial({ size: 0.115, color: '#ffe6a3', fog: false }),
    ),
  )
  const clouds = g.group(scene)
  const puff = new THREE.MeshLambertMaterial({ color: pal.cloud, flatShading: true })
  for (let i = 0; i < 18; i++) {
    const angle = i * 2.39,
      x = cos(angle) * 30,
      z = sin(angle) * 30,
      y = 3 + rng() * 7
    for (let j = 0; j < 4; j++) g.ball(clouds, x + j * 1.7, y + rng(), z, 2.6, 0.6 + rng(), 1.6, puff, 8)
    const mountain = g.cyl(scene, x, -0.5, z, 1, 7, 2 + 4 * rng(), '#354563', 6)
    mountain.rotation.z = rng() * 0.35
  }
  return (time) => {
    sea.uniforms.t.value = time
    clouds.rotation.y = 0.018 * time
  }
}

function island(scene, pal, g, rng) {
  g.cyl(scene, 0, -0.62, 0, 3.19, 3.67, 1.34, '#384665', 16)
  g.cyl(scene, 0, 0.051, 0, 3.07, 3.25, 0.13, pal.land, 16)
  const rocks = ['#283951', '#445878', '#566a83', '#374d64']
  for (let i = 0; i < 77; i++) {
    const a = i * 2.399,
      r = 3.16 + 0.46 * rng(),
      s = 0.1 + 0.42 * rng()
    const rock = g.mesh(
      scene,
      new THREE.DodecahedronGeometry(s),
      rocks[i % 4],
      cos(a) * r,
      -0.3 + 0.19 * rng(),
      sin(a) * r,
    )
    rock.rotation.set(rng(), rng(), rng())
    rock.scale.y = 0.6 + 0.54 * rng()
  }
  for (let i = 0; i < 72; i++) {
    const a = i * 2.399,
      r = 2.08 + 0.92 * rng(),
      x = cos(a) * r,
      z = sin(a) * r
    if ((x > 1.7 && z < 1.8) || (z > 1.5 && x > -0.1)) continue
    g.cyl(scene, x, 0.21, z, 0.009, 0.075, 0.12 + 0.32 * rng(), i % 2 ? '#6ca680' : '#a3bf6c', 5).rotation.z =
      rng() - 0.5
    if (i % 4 === 0) g.ball(scene, x, 0.42, z, 0.055, 0.06, 0.055, g.solid('#f3b16f', true), 6)
  }
  for (let i = 0; i < 13; i++) {
    const z = 2.53 - i * 0.25,
      x = -0.22 + 0.24 * sin(i * 0.44)
    g.cyl(scene, x, 0.124, z, 0.31, 0.34, 0.034, i % 3 ? '#9c907c' : '#ccb89a', 7).scale.z = 0.59
  }
  for (const [x, z, s] of [
    [-2.48, 0.8, 0.7],
    [-2.1, 1.4, 0.48],
    [0.44, -2.3, 1.05],
    [1.04, -2.4, 0.68],
    [-0.09, -2.55, 0.55],
  ]) {
    g.cyl(scene, x, 0.5 * s, z, 0.09, 0.14, s, '#423747', 7)
    for (let j = 0; j < 3; j++)
      g.cyl(
        scene,
        x,
        (j * 0.46 + 0.86) * s,
        z,
        0.04,
        (0.64 - j * 0.1) * s,
        0.97 * s,
        ['#1a515b', '#2f7170', '#5f9181'][j],
        7,
      )
  }
  const wood = '#9c6452'
  for (let i = 0; i < 11; i++) {
    const x = 2.08 + i * 0.26
    g.box(scene, x, 0.11, 0.78, 0.24, 0.13, 1.22, i % 3 ? wood : '#b67b5a')
    if (i % 4 === 2)
      for (const z of [0.18, 1.38]) {
        g.cyl(scene, x, -0.1, z, 0.085, 0.11, 1.17, '#584152', 8)
        g.cyl(scene, x, 0.4, z, 0.11, 0.11, 0.12, '#e8ce9d', 8)
      }
  }
  for (let j = 0; j < 3; j++) g.box(scene, 1.85 + j * 0.22, 0.24, 0.78, 0.24, 0.2, 0.64, wood, 0.035)
}

function lighthouse(scene, g) {
  const p = g.group(scene, -1.28, 0.12, -0.55)
  const ivory = '#f1d5a8',
    red = '#ae483d',
    iron = '#26354a'
  g.cyl(p, 0, 0.12, 0, 1, 1.05, 0.24, iron, 20)
  g.cyl(p, 0, 2.18, 0, 0.57, 0.91, 4, ivory, 24)
  for (const h of [1.45, 3.14]) {
    const r = 0.91 - 0.085 * (h - 0.18)
    g.cyl(p, 0, h, 0, r - 0.022, r + 0.043, 0.73, red, 24)
  }
  g.box(p, 0, 0.72, 0.835, 0.58, 1.06, 0.16, iron, 0.05)
  g.box(p, 0, 0.69, 0.941, 0.42, 0.96, 0.05, '#40647b', 0.035)
  g.ball(p, 0.14, 0.69, 0.98, 0.038, 0.038, 0.038, '#efb64a')
  for (let i = 0; i < 3; i++) {
    const y = 1.96 + 0.86 * i
    const pane = g.group(p)
    pane.rotation.y = i % 2 ? 1.05 : 0.1
    g.box(pane, 0, y, 0.945 - 0.085 * y, 0.31, 0.48, 0.055, iron)
    g.box(pane, 0, y, 0.986 - 0.085 * y, 0.205, 0.356, 0.029, g.solid('#ffbf71', true))
  }
  g.cyl(p, 0, 4.21, 0, 1.06, 0.73, 0.25, iron, 24)
  g.cyl(p, 0, 4.35, 0, 1.06, 1.06, 0.08, ivory, 24)
  for (let i = 0; i < 16; i++) {
    const a = (i * tau) / 16
    g.cyl(p, 0.97 * cos(a), 4.57, 0.97 * sin(a), 0.018, 0.018, 0.41, iron, 6)
  }
  const railing = g.mesh(p, new THREE.TorusGeometry(0.97, 0.028, 6, 24), iron, 0, 4.78, 0)
  railing.rotation.x = PI / 2
  for (let i = 0; i < 6; i++) {
    const a = (i * tau) / 6
    g.cyl(p, 0.55 * cos(a), 4.92, 0.55 * sin(a), 0.046, 0.046, 1.12, iron, 8)
  }
  g.cyl(p, 0, 5.52, 0, 0.74, 0.82, 0.13, iron, 16)
  g.cyl(p, 0, 5.83, 0, 0.08, 0.9, 0.58, red, 16)
  g.cyl(p, 0, 6.28, 0, 0.025, 0.059, 0.43, iron, 8)
  g.ball(p, 0, 6.52, 0, 0.084, 0.084, 0.084, g.solid('#ffc173', true))
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0 })
  g.cyl(p, 0, 4.92, 0, 0.4, 0.4, 0.82, bulbMat, 16)
  const glow = g.glow(p, 0, 4.96, 0.4, 4.6, '#ffd76e')
  const lantern = g.place(p, new THREE.PointLight(0xffb956, 0, 7), 0, 4.98, 0.19)
  const beamRoot = g.group(p, 0, 4.91, 0)
  const beam = g.mesh(
    beamRoot,
    new THREE.CylinderGeometry(0.28, 1.96, 12, 32, 1, true),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { level: { value: 0 } },
      vertexShader: `varying float a;
      void main(){
        vec4 q=modelViewMatrix*vec4(position,1.);
        a=pow(abs(dot(normalize(-q.xyz),normalize(normalMatrix*normal))),1.3)*uv.y;
        gl_Position=projectionMatrix*q;
      }`,
      fragmentShader: `varying float a;uniform float level;
      void main(){gl_FragColor=vec4(1.,.82,.58,a*level);}`,
    }),
    6,
    0,
    0,
  )
  beam.rotation.z = PI / 2
  return (time, power) => {
    bulbMat.color.copy(color('#324459')).lerp(color('#fff6bd'), power)
    glow.material.opacity = power
    lantern.intensity = power * 6
    beam.material.uniforms.level.value = power * 0.8
    beamRoot.rotation.z = -0.42
    beamRoot.rotation.y = 0.25 * sin(time * 1.35)
  }
}

function boat(scene, g) {
  const root = g.group(scene)
  g.cyl(root, 0, 0.27, 0, 0.61, 0.44, 0.39, '#9a433a', 10).scale.z = 1.9
  g.cyl(root, 0, 0.49, 0, 0.64, 0.64, 0.1, '#f5cc94', 10).scale.z = 1.93
  g.box(root, 0, 0.76, -0.15, 0.74, 0.52, 0.87, '#fff0d0', 0.07)
  g.box(root, 0, 1.06, -0.15, 0.86, 0.12, 1.01, '#26394f', 0.035)
  g.cyl(root, 0, 1.31, -0.33, 0.11, 0.13, 0.45, '#ab5c42')
  g.cyl(root, 0, 1.55, -0.33, 0.14, 0.14, 0.11, '#25354f')
  const glass = g.solid('#ffc463', true)
  g.box(root, 0, 0.83, 0.305, 0.55, 0.25, 0.03, glass)
  for (const d of [-1, 1]) g.box(root, 0.37 * d, 0.83, -0.12, 0.035, 0.25, 0.6, glass)
  for (const d of [-1, 1]) {
    const rim = g.mesh(root, new THREE.TorusGeometry(0.128, 0.035, 8, 16), '#ef7044', d * 0.633, 0.325, 0.13)
    rim.rotation.y = PI / 2
    g.box(root, d * 0.395, 0.83, -0.13, 0.035, 0.29, 0.058, '#355063')
    g.cyl(root, d * 0.32, 0.627, 0.59, 0.016, 0.019, 0.181, '#344560')
    g.rod(root, [0, 0.71, 1.04], [d * 0.32, 0.71, 0.59], 0.016, '#344560')
  }
  g.cyl(root, 0, 0.63, 1.04, 0.019, 0.022, 0.18, '#344560')
  g.box(root, 0, 0.83, 0.318, 0.034, 0.31, 0.05, '#365270')
  g.cyl(root, 0, 1.28, 0.12, 0.016, 0.02, 0.469, '#5a4747')
  g.ball(root, 0, 1.51, 0.12, 0.059, 0.059, 0.059, glass)
  g.glow(root, 0, 1.51, 0.12, 0.5, '#ff8840')
  const steam = Array.from({ length: 7 }, () => g.ball(root, 0, 0, 0, 1, 1, 1, '#ccbbc0', 8))
  const wake = []
  for (let i = 0; i < 9; i++) wake.push(g.ball(root, 0, 0, 0, 0.1, 0.024, 0.06, '#d5ede5', 6))
  return (time, progress) => {
    root.position.set(mix(7.9, 5.47, progress), -0.46 + 0.067 * sin(time * 2.7), mix(-7.1, 0.15, progress))
    root.rotation.set(0.052 * sin(time * 2.7), -0.25 + 0.17 * progress, 0.056 * cos(time * 2))
    steam.forEach((m, i) => {
      const p = (time * 0.52 + i / 7) % 1
      m.position.set(0.1 * sin(p * 5), 1.65 + 0.77 * p, -0.38 - 0.77 * p * p)
      m.scale.setScalar(0.118 * sin(PI * p))
    })
    wake.forEach((m, i) => {
      let u = (time + i / 9) % 1
      m.position.set((i % 2 ? 1 : -1) * (0.26 + 0.53 * u), 0.055, -1 - u * 1.1)
      m.scale.x = 0.14 * (1 - u)
    })
  }
}

function keeper(scene, g, coat) {
  const root = g.group(scene, 1, 0.135, 1.31)
  const body = g.group(root, 0, 0.47, 0)
  const navy = '#152941',
    brass = '#d78538',
    cream = '#ffdfa4',
    eyelight = g.solid('#a6fdfe', true)
  for (const d of [-1, 1]) {
    g.cyl(root, d * 0.15, 0.29, 0, 0.085, 0.087, 0.39, navy, 10)
    g.box(root, d * 0.15, 0.105, 0.041, 0.24, 0.21, 0.33, navy, 0.074)
    g.box(root, d * 0.15, 0.055, 0.041, 0.251, 0.073, 0.34, '#75443c', 0.03)
  }
  g.cyl(body, 0, 0.27, 0, 0.255, 0.37, 0.59, coat, 16)
  g.cyl(body, 0, 0.005, 0, 0.37, 0.381, 0.061, cream, 16)
  g.cyl(body, 0, 0.54, 0, 0.37, 0.34, 0.134, '#ffbb54')
  for (let i = 0; i < 3; i++) g.ball(body, 0, 0.13 + i * 0.13, 0.355 - i * 0.03, 0.027, 0.027, 0.023, brass)
  g.cyl(body, 0, 0.624, 0, 0.186, 0.235, 0.32, navy, 14)
  const head = g.group(body, 0, 0.97, 0)
  g.box(head, 0, 0, 0, 1.04, 0.77, 0.77, cream, 0.21)
  g.box(head, 0, -0.025, 0.27, 0.97, 0.58, 0.36, '#945037', 0.17)
  g.box(head, 0, -0.026, 0.305, 0.909, 0.516, 0.35, navy, 0.17)
  const eyes = []
  const arms = []
  for (const d of [-1, 1]) {
    const light = g.box(head, d * 0.177, 0.005, 0.488, 0.071, 0.157, 0.038, eyelight, 0.025)
    eyes.push(light)
    g.box(head, d * 0.27, -0.108, 0.48, 0.094, 0.024, 0.024, g.solid('#ffa382', true), 0.008)
    g.cyl(head, 0.54 * d, 0, 0.01, 0.183, 0.183, 0.112, coat, 16).rotation.z = PI / 2
    g.cyl(head, 0.603 * d, 0, 0.01, 0.113, 0.113, 0.042, brass, 16).rotation.z = PI / 2
    const arm = g.group(body, d * 0.31, 0.413, 0)
    g.cyl(arm, 0, -0.19, 0, 0.115, 0.097, 0.41, coat, 12)
    g.cyl(arm, 0, -0.38, 0, 0.124, 0.121, 0.105, cream, 12)
    g.ball(arm, 0, -0.47, 0.022, 0.108, 0.13, 0.12, navy)
    arms.push(arm)
  }
  g.rod(head, [-0.193, 0.333, 0], [-0.31, 0.62, 0], 0.022, brass)
  g.ball(head, -0.31, 0.62, 0, 0.062, 0.062, 0.062, g.solid('#ffe87c', true))
  const strips = []
  const scarf = g.group(body, -0.27, 0.53, -0.1)
  for (let i = 0; i < 7; i++)
    strips.push(g.box(scarf, -i * 0.083, 0, 0, 0.103, 0.128, 0.066, i === 5 ? cream : '#ffae45'))
  g.ball(scene, 1, 0.119, 1.31, 0.52, 0.011, 0.42, '#304347', 16)
  g.ball(scene, -1.5, 0.119, -0.75, 1.41, 0.01, 1.31, '#344a55', 24)
  return ({ time, shot, p, star }) => {
    const rejoice = shot.action === 'rejoice',
      wave = shot.action === 'wave'
    const lift = shot.action === 'lift',
      offer = shot.action === 'offer'
    const raised = lift ? 1 - smooth(clamp((p - 0.3) * 1.8)) : offer ? smooth(clamp(p * 1.8)) : 0
    const bounce = rejoice ? 0.1 * Math.abs(sin(tau * time)) : 0
    root.position.y = 0.135 + bounce
    body.position.y = 0.47 + 0.017 * sin(3.25 * time)
    root.rotation.y = wave
      ? 1.09
      : rejoice
        ? 0.32 + 0.14 * sin(4 * time)
        : shot.action === 'watch'
          ? -0.84
          : lift
            ? -0.48 * p
            : 0.19
    head.rotation.x = offer
      ? 0.22 * sin(PI * p)
      : lift
        ? -0.1 - 0.46 * p
        : shot.action === 'watch'
          ? -0.5
          : shot.action === 'wait'
            ? 0.16
            : 0.056 * sin(4 * time)
    head.rotation.z = 0.06 * sin(time * 2.3)
    const blink = (time + 0.51) % 2.15
    eyes.forEach(
      (eye) => (eye.scale.y = blink < 0.125 ? 0.13 + (0.87 * Math.abs(blink - 0.0625)) / 0.0625 : 1),
    )
    arms.forEach((arm, i) => {
      const waving = (wave && i === 1) || rejoice
      const d = i ? 1 : -1
      arm.rotation.x = waving ? -0.39 : -raised * 1.41
      arm.rotation.z =
        d * (waving ? 2.3 + 0.51 * sin(time * 8 + i) : 0.23 - 0.55 * raised + 0.05 * sin(time * 4 + i))
    })
    strips.forEach((piece, i) => {
      piece.position.y = -0.035 * i + 0.079 * sin(time * 6 - i * 0.5)
      piece.position.z = -i * 0.038
      piece.rotation.z = 0.3 + 0.4 * cos(time * 6 - i * 0.5)
    })
  }
}

function subtitles(ctx, state, w, h) {
  const { shot, fade } = state
  const gradient = ctx.createLinearGradient(0, h * 0.735, 0, h)
  gradient.addColorStop(0, 'rgba(9,15,38,0)')
  gradient.addColorStop(1, 'rgba(9,15,38,.56)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, h * 0.735, w, h * 0.265)
  if (!shot.caption) return
  ctx.save()
  ctx.globalAlpha = fade
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const fontSize = Math.round(w * 0.052)
  ctx.font = '600 ' + fontSize + 'px "PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif'
  const lines = []
  let current = ''
  for (const c of shot.caption) {
    if (c === '\n' || ctx.measureText(current + c).width > w * 0.86) {
      lines.push(current)
      current = ''
    }
    if (c !== '\n') current += c
  }
  lines.push(current)
  ctx.fillStyle = '#fff6dc'
  ctx.shadowColor = 'rgba(0,10,30,.88)'
  ctx.shadowBlur = fontSize * 0.35
  ctx.shadowOffsetY = fontSize * 0.09
  lines.forEach((line, i) => ctx.fillText(line, w / 2, h * 0.877 - (lines.length - i - 1) * fontSize * 1.4))
  ctx.restore()
}

export function createStage(canvas, story) {
  if (story.cast) return createTheatre(canvas, story, { primitives, subtitles })
  checkStory(story)
  const w = canvas.width,
    h = canvas.height
  const ctx = canvas.getContext('2d', { alpha: false })
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(w, h, false)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(42, w / h, 0.045, 150)
  const g = primitives()
  const pal = palettes[story.palette]
  let seed = 217
  const rng = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  scene.fog = new THREE.FogExp2(pal.fog, 0.033)
  scene.add(new THREE.HemisphereLight('#fff0d9', '#84a2dc', 1.57))
  g.place(scene, new THREE.DirectionalLight(pal.light, 2.08), 4.5, 8, 4)
  g.place(scene, new THREE.DirectionalLight('#86cbff', 1.47), -4, 4, -4)
  const animateSky = coast(scene, pal, g, rng)
  island(scene, pal, g, rng)
  const animateTower = lighthouse(scene, g)
  const animateBoat = boat(scene, g)
  const animateKeeper = keeper(scene, g, story.coat)
  const starRoot = g.group(scene)
  const lamp = g.star(starRoot, 0, 0, 0, 0.28, g.solid('#ffdf68', true))
  g.star(starRoot, 0, 0, 0.088, 0.178, g.solid('#fffabd', true))
  g.glow(starRoot, 0, 0, 0.11, 1.76, '#ffb549')
  const point = g.place(starRoot, new THREE.PointLight(0xffaa50, 1.15, 3), 0, 0.035, 0.21)
  const arc = new THREE.CubicBezierCurve3(
    vec(1.13, 1.07, 1.95),
    vec(0.98, 3.16, 2.56),
    vec(1.14, 5.47, 0.21),
    vec(-1.28, 5.08, -0.55),
  )
  const parade = Array.from({ length: 16 }, (_, i) => {
    const a = tau * rng(),
      r = 1.2 + rng() * 2.3
    return g.star(
      scene,
      1 + cos(a) * r,
      0,
      1.4 + sin(a) * r,
      0.048 + 0.102 * rng(),
      g.solid(i % 2 ? '#ffda6d' : '#fffad0', true),
    )
  })
  const trail = Array.from({ length: 11 }, () => g.ball(scene, 0, 0, 0, 1, 1, 1, g.solid('#fff2ae', true), 6))
  function draw(frame, script = story) {
    const state = sample(script, frame)
    const { time, star, boat, shot, p, camera: pose } = state
    const power = smooth(clamp((star - 0.84) / 0.16))
    camera.position.set(...pose.slice(0, 3))
    camera.lookAt(...pose.slice(3, 6))
    camera.fov = pose[6]
    camera.updateProjectionMatrix()
    animateSky(time)
    animateTower(time, power)
    animateBoat(time, boat)
    animateKeeper(state)
    const travel = clamp((star - 0.08) / 0.92)
    starRoot.position.copy(arc.getPoint(travel))
    starRoot.position.y += 0.047 * sin(time * 6)
    starRoot.quaternion.copy(camera.quaternion)
    starRoot.rotateZ(0.18 * sin(time * 4))
    const magnitude = smooth(clamp(star / 0.05)) * (1 - power)
    starRoot.scale.setScalar(magnitude * (0.67 + 0.33 * smooth(clamp(travel * 9)) + 0.04 * sin(time * 7)))
    point.intensity = magnitude * 1.18
    starRoot.visible = magnitude > 0
    lamp.rotation.z = 0.08 * sin(time * 3)
    trail.forEach((m, i) => {
      const q = travel - (i + 1) * 0.018
      m.visible = q > 0 && star < 1
      if (!m.visible) return
      m.position.copy(arc.getPoint(q))
      m.position.x += 0.078 * sin(i * 3 + time * 2)
      m.scale.setScalar(0.042 * (1 - i / 13))
    })
    parade.forEach((m, i) => {
      m.visible = shot.action === 'rejoice'
      m.position.y = 0.32 + ((time * 0.36 + i * 0.39) % 1) * 2.45
      m.scale.setScalar(smooth(clamp(p * 3)) * (0.76 + 0.26 * sin(time * 6 + i)))
      m.quaternion.copy(camera.quaternion)
      m.rotateZ(time + i)
    })
    renderer.render(scene, camera)
    ctx.drawImage(renderer.domElement, 0, 0)
    subtitles(ctx, state, w, h)
  }
  function dispose() {
    const materials = new Set()
    scene.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose()
      if (obj.material) materials.add(obj.material)
    })
    materials.forEach((m) => {
      m.map?.dispose()
      m.dispose()
    })
    renderer.dispose()
    renderer.forceContextLoss()
  }
  return { draw, dispose }
}
