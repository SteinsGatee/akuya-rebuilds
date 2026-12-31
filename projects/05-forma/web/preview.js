import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { gsap } from 'gsap'

const views = {
  iso: [1.22, -1.75, 1.42],
  top: [0, -0.0001, 1],
  front: [0, -1, 0.0001],
  side: [1, 0, 0.0001],
}
const vector = (p) => new THREE.Vector3(...p)

export function viewport(canvas, labels) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.16
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 2000)
  camera.up.set(0, 0, 1)
  const room = new RoomEnvironment()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const env = pmrem.fromScene(room, 0.045)
  scene.environment = env.texture
  scene.environmentIntensity = 0.82
  room.dispose()
  pmrem.dispose()
  const material = new THREE.MeshStandardMaterial({ color: 0xd58c2b, roughness: 0.36, metalness: 0.37 })
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
  mesh.castShadow = true
  mesh.receiveShadow = true
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x152b34, transparent: true, opacity: 0.42 })
  const edges = new THREE.LineSegments(new THREE.BufferGeometry(), edgeMaterial)
  const grid = new THREE.GridHelper(40, 80, 0x97aaa6, 0xb7c5c0)
  grid.rotation.x = Math.PI / 2
  grid.material.transparent = true
  grid.material.opacity = 0.32
  const pad = new THREE.Mesh(
    new THREE.PlaneGeometry(50, 50),
    new THREE.ShadowMaterial({ color: 0x294340, opacity: 0.28 }),
  )
  pad.receiveShadow = true
  const light = new THREE.DirectionalLight(0xfff2da, 2.68)
  light.position.set(-3, -5, 8)
  light.castShadow = true
  light.shadow.mapSize.set(1536, 1536)
  Object.assign(light.shadow.camera, { left: -4, right: 4, bottom: -4, top: 4, near: 1, far: 24 })
  light.shadow.normalBias = 0.009
  light.shadow.bias = -0.00015
  light.shadow.radius = 3
  const other = new THREE.DirectionalLight(0xd7edff, 1.5)
  other.position.set(4, 4, 5)
  const sky = new THREE.HemisphereLight(0xeefaff, 0x8a877d, 1.0)
  sky.position.set(0, 0, 4)
  scene.add(mesh, edges, grid, pad, light, other, sky)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = false
  controls.minZoom = 0.35
  controls.maxZoom = 6
  controls.screenSpacePanning = true
  let dirty = true,
    width = 1,
    height = 1,
    extent,
    size,
    timer,
    center,
    scale
  const redraw = () => {
    dirty = true
  }
  controls.addEventListener('change', redraw)
  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect()
    width = Math.max(1, rect.width)
    height = Math.max(1, rect.height)
    const aspect = width / height,
      half = Math.max(2.3, 2.72 / aspect)
    Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half })
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    redraw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas.parentElement)
  resize()
  function setView(key, animated = true) {
    timer?.kill()
    const dest = vector(views[key]).normalize().multiplyScalar(10)
    controls.target.set(0, 0, 0)
    camera.zoom = 1
    camera.updateProjectionMatrix()
    const sync = () => {
      camera.lookAt(controls.target)
      controls.update()
      redraw()
    }
    if (!animated || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      camera.position.copy(dest)
      sync()
    } else {
      timer = gsap.to(camera.position, {
        x: dest.x,
        y: dest.y,
        z: dest.z,
        duration: 0.52,
        ease: 'expo.out',
        onUpdate: sync,
      })
    }
  }
  function annotate() {
    if (!extent) return
    const [a, b, c] = extent.toArray()
    const segments = [
      [
        [-a, -b - 0.32, -c],
        [a, -b - 0.32, -c],
      ],
      [
        [a + 0.32, -b, -c],
        [a + 0.32, b, -c],
      ],
      [
        [-a - 0.2, -b - 0.08, -c],
        [-a - 0.2, -b - 0.08, c],
      ],
    ]
    const project = (p) => {
      const v = vector(p).project(camera)
      return [(v.x + 1) * width * 0.5, (1 - v.y) * height * 0.5]
    }
    segments.forEach(([one, two], i) => {
      const group = labels.children[i]
      const [x, y] = project(one),
        [u, v] = project(two)
      const dist = Math.hypot(x - u, y - v)
      const midX = (x + u) / 2,
        midY = (y + v) / 2
      group.style.display =
        dist < 43 || midX < 32 || midX > width - 32 || midY < 34 || midY > height - 34 ? 'none' : ''
      if (dist < 1) return
      const dx = (4 * (y - v)) / dist,
        dy = (4 * (u - x)) / dist
      group
        .querySelector('path')
        .setAttribute(
          'd',
          'M' +
            x +
            ' ' +
            y +
            'L' +
            u +
            ' ' +
            v +
            'M' +
            (x - dx) +
            ' ' +
            (y - dy) +
            'l' +
            2 * dx +
            ' ' +
            2 * dy +
            'M' +
            (u - dx) +
            ' ' +
            (v - dy) +
            'l' +
            2 * dx +
            ' ' +
            2 * dy,
        )
      const tag = group.querySelector('g')
      tag.setAttribute('transform', 'translate(' + midX + ' ' + midY + ')')
      group.querySelector('text').textContent = Number(size[i].toFixed(3))
    })
  }
  function draw() {
    if (!dirty) return
    renderer.render(scene, camera)
    annotate()
    dirty = false
  }
  renderer.setAnimationLoop(draw)
  const key = (e) => {
    const delta = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (delta) {
      const pos = new THREE.Spherical().setFromVector3(
        camera.position
          .clone()
          .sub(controls.target)
          .applyAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2),
      )
      pos.theta += 0.17 * delta[0]
      pos.phi = THREE.MathUtils.clamp(pos.phi + 0.17 * delta[1], 0.01, Math.PI - 0.01)
      camera.position
        .setFromSpherical(pos)
        .applyAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2)
        .add(controls.target)
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      camera.zoom = THREE.MathUtils.clamp(camera.zoom * (e.key === '-' ? 0.85 : 1.18), 0.35, 6)
      camera.updateProjectionMatrix()
    } else if (e.key === 'Home') {
      setView('iso')
    } else return
    controls.update()
    redraw()
    e.preventDefault()
  }
  canvas.addEventListener('keydown', key)
  setView('iso', false)
  return {
    setView,
    hit(clientX, clientY) {
      const r = canvas.getBoundingClientRect()
      const pos = new THREE.Vector2(
        ((clientX - r.left) * 2) / r.width - 1,
        1 - ((clientY - r.top) * 2) / r.height,
      )
      const ray = new THREE.Raycaster()
      ray.setFromCamera(pos, camera)
      const hit = ray.intersectObject(mesh)[0]
      if (!hit) return null
      return hit.point
        .divideScalar(scale)
        .add(center)
        .toArray()
        .map((v) => Number(v.toFixed(2)))
    },
    display(data) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.points.flat(), 3))
      geometry.setIndex(data.faces.flat())
      const faceGeometry = geometry.toNonIndexed()
      geometry.dispose()
      faceGeometry.computeVertexNormals()
      const high = vector(data.report.max_mm),
        low = vector(data.report.min_mm)
      center = high.clone().add(low).multiplyScalar(0.5)
      size = high.clone().sub(low).toArray()
      scale = 3.65 / Math.max(...size)
      extent = vector(size).multiplyScalar(0.5 * scale)
      faceGeometry.translate(-center.x, -center.y, -center.z)
      faceGeometry.scale(scale, scale, scale)
      mesh.geometry.dispose()
      mesh.geometry = faceGeometry
      edges.geometry.dispose()
      edges.geometry = new THREE.EdgesGeometry(faceGeometry, 20)
      grid.position.z = pad.position.z = -extent.z - 0.003
      mesh.visible = true
      redraw()
    },
    style(color, lines) {
      material.color.set(color)
      edges.visible = lines
      redraw()
    },
    png() {
      draw()
      return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    },
    dispose() {
      timer?.kill()
      renderer.setAnimationLoop(null)
      observer.disconnect()
      canvas.removeEventListener('keydown', key)
      controls.dispose()
      for (const obj of [mesh, edges, grid, pad]) {
        obj.geometry.dispose()
        obj.material.dispose()
      }
      light.shadow.dispose()
      env.dispose()
      renderer.dispose()
    },
  }
}
