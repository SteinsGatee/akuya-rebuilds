// Standalone WebGL 2 renderer. This function is embedded only in flight games.
// Geometry is built once. Per-frame changes move the camera and model transforms.
export function createFlightView(settings, canvas, reduced) {
  const target = document.createElement('canvas')
  const gl = target.getContext('webgl2', {
    alpha: false,
    antialias: true,
    depth: true,
    powerPreference: 'low-power',
  })
  if (!gl) throw new Error('这款飞行游戏需要 WebGL 2，请用支持硬件加速的浏览器打开。')
  const { PI, sin, cos, sqrt, hypot, max, min, pow } = Math,
    TAU = 2 * PI
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const scale = (a, n) => [a[0] * n, a[1] * n, a[2] * n]
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const unit = (p) => scale(p, 1 / (hypot(...p) || 1))
  const rgb = (hex) => [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ]
  const clamp = (v, a, b) => max(a, min(b, v))
  let seed = settings.seed
  const roll = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const config = settings.flight
  const biomes = {
    dawn: {
      zenith: '#404e9f',
      edge: '#ffb68f',
      low: '#d18387',
      sun: '#fff5bc',
      cloud: '#f7c7c8',
      land: '#85b47b',
      stone: '#645974',
      rock: '#96716c',
      pine: '#336460',
      snow: '#ffccaf',
      roof: '#c44f3f',
      wall: '#ffe9b3',
      star: false,
    },
    alpine: {
      zenith: '#18549f',
      edge: '#9bddff',
      low: '#8bafd6',
      sun: '#fff9e7',
      cloud: '#d2dffa',
      land: '#f4f9ff',
      stone: '#485e87',
      rock: '#88a8c2',
      pine: '#246679',
      snow: '#f8fbff',
      roof: '#287080',
      wall: '#f4c3a0',
      star: false,
    },
    night: {
      zenith: '#081438',
      edge: '#67448b',
      low: '#21375f',
      sun: '#d5faff',
      cloud: '#585284',
      land: '#476188',
      stone: '#273563',
      rock: '#494474',
      pine: '#32818c',
      snow: '#7c86b9',
      roof: '#de526f',
      wall: '#b6809c',
      star: true,
    },
    jungle: {
      zenith: '#007c9c',
      edge: '#afeee1',
      low: '#469692',
      sun: '#ffe8a0',
      cloud: '#e6e8b9',
      land: '#9acc66',
      stone: '#366263',
      rock: '#628465',
      pine: '#15705a',
      snow: '#7ba96a',
      roof: '#c37a3d',
      wall: '#ffc579',
      star: false,
    },
  }
  const pal = biomes[config.scene]
  const night = pal.star
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const mul = (m, v) => [
    m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
    m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
    m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
  ]
  function rotate(roll = 0, pitch = 0, yaw = 0, k = 1) {
    const x = [cos(yaw), 0, -sin(yaw)],
      z = [sin(yaw), 0, cos(yaw)]
    const y = add([0, cos(pitch), 0], scale(z, sin(pitch)))
    return [
      ...scale(add(scale(x, cos(roll)), scale(y, sin(roll))), k),
      ...scale(add(scale(x, -sin(roll)), scale(y, cos(roll))), k),
      ...scale(add(scale(z, cos(pitch)), [0, -sin(pitch), 0]), k),
    ]
  }
  function program(vertex, fragment, names) {
    const handle = gl.createProgram()
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(kind)
      gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
      gl.attachShader(handle, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(handle)
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle))
    const uniforms = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(handle, n)]))
    return { handle, ...uniforms }
  }

  const sky = program(
    `
    out vec2 clip;
    void main(){
      clip=vec2((gl_VertexID<<1)&2, gl_VertexID&2)*2.-1.;
      gl_Position=vec4(clip,.99,1.);
    }`,
    `
    in vec2 clip;
    out vec4 fragment;
    uniform vec3 zenith,horizon,low,sun;
    uniform mat3 axes;
    uniform vec2 lens;
    uniform float clock;
    uniform bool stars;
    float hash(vec2 p){return fract(sin(dot(p,vec2(163.42,63.64)))*47628.181);}
    float noise(vec2 p){
      vec2 a=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(hash(a),hash(a+vec2(1.,0.)),f.x),mix(hash(a+vec2(0.,1.)),hash(a+vec2(1.)),f.x),f.y);
    }
    void main(){
      vec3 ray=normalize(axes*vec3(clip/lens,1.));
      float h=ray.y;
      vec3 col=mix(horizon,zenith,pow(clamp((h+.025)*2.26,0.,1.),.63));
      col=mix(col,low,smoothstep(.02,.68,-h));
      vec2 q=vec2(atan(ray.x,-ray.z),h);
      float distanceToSun=distance(ray,normalize(vec3(-.286,.055,-1.)));
      col+=sun*.2*exp(-distanceToSun*5.8);
      col=mix(col,sun,1.-smoothstep(.067,.071,distanceToSun));
      if(stars){
        vec2 field=q*180.;
        float v=hash(floor(field));
        col+=vec3(.72,.84,1.)*step(.984,v)*(1.-smoothstep(.02,.25,length(fract(field)-.5)))*smoothstep(0.,.22,h);
        float band=.18+.071*sin(q.x*11.+clock*.21)+.06*sin(q.x*3.-clock*.28);
        col+=vec3(.06,.65,.47)*exp(-abs(h-band)*17.)*(.72+.22*sin(120.*q.x+clock));
      }else{
        vec2 c=q*vec2(5.,39.)+vec2(clock*.009,0.);
        float mist=noise(c)+.42*noise(2.*c)+.18*noise(c*5.);
        col=mix(col,sun,.31*smoothstep(.89,1.34,mist)*smoothstep(0.,.08,h));
      }
      fragment=vec4(col,1.);
    }`,
    ['axes', 'lens', 'zenith', 'horizon', 'low', 'sun', 'stars', 'clock'],
  )
  const lit = program(
    `
    layout(location=0) in vec3 position;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec4 paint;
    uniform mat3 model,axes;
    uniform vec3 origin,eye;
    uniform vec2 lens;
    out vec3 n,view;
    out vec4 tint;
    out float depth;
    void main(){
      vec3 p=origin+model*position;
      vec3 v=transpose(axes)*(p-eye);
      n=normalize(model*normal);
      view=eye-p;
      depth=v.z;
      tint=paint;
      gl_Position=vec4(lens*v.xy,v.z*1.00334-.401,v.z);
    }`,
    `
    in vec3 n,view;
    in vec4 tint;
    in float depth;
    uniform vec3 fog,key,fill;
    uniform float diffuse;
    out vec4 fragment;
    void main(){
      vec3 N=normalize(n),V=normalize(view);
      if(dot(N,V)<0.)N=-N;
      vec3 L=normalize(vec3(-.52,.93,.19));
      float fresnel=pow(1.-max(0.,dot(N,V)),3.);
      float lambert=max(0.,dot(N,L));
      vec3 ambient=mix(vec3(.34,.30,.46),fill,.5+.5*N.y);
      vec3 lit=tint.rgb*(ambient+key*lambert*diffuse);
      lit+=key*(.13*fresnel+.24*pow(max(0.,dot(N,normalize(L+V))),32.));
      lit=mix(lit,tint.rgb*1.19,clamp(tint.a,0.,1.));
      float haze=1.-exp(-.027*max(depth-10.,0.));
      lit=mix(lit,fog,min(.98,haze*(1.-.25*tint.a)));
      fragment=vec4(lit,1.);
    }`,
    ['model', 'origin', 'eye', 'axes', 'lens', 'fog', 'key', 'fill', 'diffuse'],
  )

  let triangles = 0
  const resources = []
  function shape(draw) {
    const data = []
    const colorCache = new Map()
    function tri(a, b, c, paint, emissive = 0) {
      const n = unit(cross(sub(b, a), sub(c, a)))
      if (!colorCache.has(paint)) colorCache.set(paint, rgb(paint))
      const color = colorCache.get(paint)
      for (const v of [a, b, c]) data.push(...v, ...n, ...color, emissive)
    }
    function quad(a, b, c, d, paint, emit) {
      tri(a, b, c, paint, emit)
      tri(a, c, d, paint, emit)
    }
    function box(center, size, c, rotation = identity, emit = 0) {
      const points = []
      for (let i = 0; i < 8; i++)
        points.push(
          add(
            center,
            mul(
              rotation,
              size.map((a, d) => a * (((i >> d) & 1) - 0.5)),
            ),
          ),
        )
      for (const [i, j, k, l] of [
        [0, 2, 3, 1],
        [4, 5, 7, 6],
        [0, 4, 6, 2],
        [1, 3, 7, 5],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
      ])
        quad(points[i], points[j], points[k], points[l], c, emit)
    }
    function column(a, b, start, end, c, n = 9, emit = 0) {
      const axis = unit(sub(b, a))
      const u = unit(cross(axis, abs(axis[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1])),
        v = cross(axis, u)
      function at(i) {
        return add(scale(u, cos((i * tau) / n)), scale(v, sin((i * tau) / n)))
      }
      for (let i = 0; i < n; i++) {
        const q = at(i),
          r = at(i + 1)
        const p0 = add(a, scale(q, start)),
          p1 = add(a, scale(r, start)),
          p2 = add(b, scale(r, end)),
          p3 = add(b, scale(q, end))
        if (start > 0) tri(a, p1, p0, c, emit)
        if (end > 0) tri(b, p3, p2, c, emit)
        if (start > 0) tri(p0, p1, p2, c, emit)
        if (end > 0) tri(p0, p2, p3, c, emit)
      }
    }
    function ball(center, size, c, n = 9, emit = 0) {
      const rows = Math.max(3, Math.round(n * 0.56))
      const at = (i, j) => {
        const a = (tau * i) / n,
          b = PI * (j / rows - 0.5)
        return add(center, [size[0] * cos(a) * cos(b), size[1] * sin(b), size[2] * sin(a) * cos(b)])
      }
      for (let i = 0; i < n; i++)
        for (let j = 0; j < rows; j++) {
          const a = at(i, j),
            b = at(i + 1, j),
            d = at(i, j + 1),
            e = at(i + 1, j + 1)
          if (j > 0) tri(a, b, e, c, emit)
          if (j < rows - 1) tri(a, e, d, c, emit)
        }
    }
    function prism(points, y, d, c, emit = 0) {
      const a = points.map(([x, z]) => [x, y, z]),
        b = a.map(([x, y, z]) => [x, y + d, z])
      for (let i = 1; i < points.length - 1; i++) {
        tri(a[0], a[i], a[i + 1], c, emit)
        tri(b[0], b[i + 1], b[i], c, emit)
      }
      for (let i = 0; i < points.length; i++) {
        const j = (i + 1) % points.length
        quad(a[i], a[j], b[j], b[i], c, emit)
      }
    }
    draw({ tri, quad, box, column, ball, prism })
    const vao = gl.createVertexArray(),
      buffer = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW)
    for (const [id, offset] of [
      [0, 0],
      [1, 12],
      [2, 24],
    ]) {
      gl.enableVertexAttribArray(id)
      gl.vertexAttribPointer(id, id === 2 ? 4 : 3, gl.FLOAT, false, 40, offset)
    }
    gl.bindVertexArray(null)
    const vertices = data.length / 10
    triangles += vertices / 3
    resources.push({ vao, buffer })
    return (origin, model = identity) => {
      gl.bindVertexArray(vao)
      gl.uniformMatrix3fv(lit.model, false, model)
      gl.uniform3fv(lit.origin, origin)
      gl.drawArrays(gl.TRIANGLES, 0, vertices)
    }
  }
  const { abs } = Math,
    tau = TAU
  const ivory = '#fff1ce',
    dark = '#16243d',
    metal = '#396373',
    orange = '#fa8032',
    gold = '#ffc641'
  const red = config.paint
  const craft = shape(({ box, column, prism, ball, tri }) => {
    // Tapered fuselage and high-contrast wing stripes have their own silhouettes.
    const profile = [
      [-1.17, 0.09, 0.085],
      [-1, 0.22, 0.19],
      [-0.49, 0.29, 0.276],
      [0.03, 0.272, 0.245],
      [0.52, 0.184, 0.172],
      [1.05, 0.076, 0.087],
    ]
    for (let k = 0; k < profile.length - 1; k++) {
      const a = profile[k],
        b = profile[k + 1]
      const vertex = (r, i) => [cos((i * tau) / 10) * r[1], sin((i * tau) / 10) * r[2], r[0]]
      for (let i = 0; i < 10; i++) {
        const p = vertex(a, i),
          q = vertex(a, i + 1),
          r = vertex(b, i + 1),
          s = vertex(b, i)
        const c = i >= 6 && i <= 8 ? ivory : k === 1 ? orange : red
        tri(p, q, r, c)
        tri(p, r, s, c)
      }
    }
    ball([0, 0.205, -0.24], [0.218, 0.212, 0.36], dark, 14)
    ball([0, 0.249, -0.255], [0.196, 0.187, 0.308], '#3b97b8', 14)
    ball([-0.053, 0.334, -0.18], [0.109, 0.084, 0.171], '#8bd3d2', 11)
    box([0, 0.13, 0.4], [0.072, 0.049, 0.31], ivory)
    prism(
      [
        [-0.51, 0.98],
        [-0.51, 0.86],
        [0, 0.656],
        [0.51, 0.86],
        [0.51, 0.98],
        [0, 0.945],
      ],
      0.018,
      0.055,
      ivory,
    )
    for (const side of [-1, 1]) {
      const wing = (a, b, c) => {
        const front = (x) => -0.52 + x * 0.21,
          back = (x) => 0.215 + x * 0.003
        prism(
          [
            [side * a, front(a)],
            [side * b, front(b)],
            [side * b, back(b)],
            [side * a, back(a)],
          ],
          -0.034,
          0.097,
          c,
        )
      }
      wing(0.125, 0.72, red)
      wing(0.72, 0.88, ivory)
      wing(0.88, 1.24, red)
      prism(
        [
          [side * 1.24, -0.26],
          [side * 1.49, -0.099],
          [side * 1.44, 0.174],
          [side * 1.24, 0.222],
        ],
        -0.028,
        0.083,
        ivory,
      )
      box([side * 1.407, 0.087, 0.046], [0.068, 0.249, 0.24], red, rotate(-0.35 * side))
      ball([side * 1.48, 0.14, 0.032], [0.045, 0.039, 0.064], side === 1 ? '#84ffee' : '#ff9169', 7, 1)
      column([side * 0.627, -0.008, -0.63], [side * 0.627, -0.008, 0.223], 0.119, 0.127, red)
      column([side * 0.627, -0.008, -0.655], [side * 0.627, -0.008, -0.55], 0.115, 0.132, dark)
      column([side * 0.627, -0.008, 0.183], [side * 0.627, -0.008, 0.286], 0.131, 0.111, metal)
      column([side * 0.627, -0.008, 0.286], [side * 0.627, -0.008, 0.296], 0.093, 0.093, '#b0faff', 12, 1)
    }
    for (const x of [-0.025, 0.025]) {
      tri([x, 0.03, 0.51], [x, 0.52, 0.86], [x, 0.065, 1.05], red)
      tri([x * 1.05, 0.11, 0.695], [x * 1.05, 0.368, 0.855], [x * 1.05, 0.086, 0.937], ivory)
    }
    column([0, 0.067, 1.046], [0, 0.506, 0.866], 0.018, 0.03, red, 6)
  })
  const rotor = shape(({ box, ball }) => {
    box([0, 0, 0], [0.056, 0.745, 0.012], dark)
    for (const s of [-1, 1]) box([0, s * 0.34, 0], [0.058, 0.07, 0.018], gold)
    ball([0, 0, 0], [0.071, 0.071, 0.053], ivory, 8)
  })

  function ringMesh(c, active) {
    return shape(({ quad, box, ball }) => {
      const n = 56
      function surface(radius, offset, i) {
        const a = (i * tau) / n
        return [radius * cos(a), radius * sin(a), offset]
      }
      for (let i = 0; i < n; i++) {
        const a = surface(0.98, 0.045, i),
          b = surface(0.98, 0.045, i + 1),
          d = surface(1.087, 0.045, i),
          e = surface(1.087, 0.045, i + 1)
        quad(a, b, e, d, i % 7 === 0 ? ivory : c, active ? 0.88 : 0.14)
        quad(d, e, surface(1.09, -0.062, i + 1), surface(1.09, -0.062, i), dark)
        quad(a, b, surface(0.98, -0.062, i + 1), surface(0.98, -0.062, i), orange, 0.6)
        if (active && i % 7 === 0) {
          const angle = (i * tau) / n
          box([1.04 * cos(angle), 1.04 * sin(angle), 0.052], [0.225, 0.113, 0.154], dark, rotate(angle))
          ball([1.045 * cos(angle), 1.045 * sin(angle), 0.134], [0.035, 0.035, 0.04], ivory, 6, 1)
        }
      }
    })
  }
  const gate = ringMesh('#ffb426', true)
  const farGate = ringMesh(night ? '#63dded' : '#68cfda', false)
  const token = shape(({ tri }) => {
    const v = (i) => [
      cos((i * PI) / 4) * (i % 2 ? 0.135 : 0.36),
      sin((i * PI) / 4) * (i % 2 ? 0.16 : 0.49),
      0,
    ]
    for (let i = 0; i < 8; i++) {
      tri(v(i), v(i + 1), [0, 0, 0.17], i % 2 ? gold : ivory, 0.64)
      tri(v(i), v(i + 1), [0, 0, -0.17], orange, 0.69)
    }
  })
  const turbine = shape(({ box, column }) => {
    for (let i = 0; i < 4; i++) {
      const a = (i * PI) / 2
      box([cos(a) * 0.86, sin(a) * 0.86, 0], [1.7, 0.095, 0.096], dark, rotate(a))
      box(
        [cos(a) * 1.11 - sin(a) * 0.13, sin(a) * 1.11 + cos(a) * 0.13, 0.025],
        [1.21, 0.29, 0.061],
        ivory,
        rotate(a),
      )
      box(
        [cos(a) * 1.61 - sin(a) * 0.13, sin(a) * 1.61 + cos(a) * 0.13, 0.055],
        [0.16, 0.29, 0.065],
        red,
        rotate(a),
      )
    }
    column([0, 0, -0.04], [0, 0, 0.27], 0.24, 0.15, pal.roof)
  })

  function island(kind) {
    return shape(({ column, ball, box, tri }) => {
      const n = 13
      const rings = Array.from({ length: n }, (_, i) => {
        const a = (i * tau) / n,
          r = 0.85 + 0.31 * roll()
        return [
          [r * 3.4 * cos(a), 0, r * 2.58 * sin(a)],
          [r * 3.54 * cos(a), -0.28, r * 2.76 * sin(a)],
          [r * 2.1 * cos(a), -0.8 - 2.57 * roll(), r * 1.83 * sin(a)],
          [r * 1.43 * cos(a), -2.29 - 2.4 * roll(), r * 0.75 * sin(a)],
        ]
      })
      rings.forEach((row, i) => {
        const p = rings[(i + 1) % n]
        tri([0, 0.03, 0], row[0], p[0], pal.land)
        for (let j = 0; j < 3; j++) {
          const tint = !j ? pal.land : roll() < 0.43 ? pal.stone : pal.rock
          tri(row[j], row[j + 1], p[j], tint)
          tri(row[j + 1], p[j + 1], p[j], tint)
        }
        tri(row[3], p[3], [0, -4.24, 0], pal.stone)
      })
      const pine = (x, z, h) => {
        column([x, 0, z], [x, 0.81 * h, z], 0.068, 0.057, '#523b45', 5)
        for (let k = 0; k < 3; k++) {
          const y = h * (0.25 + 0.197 * k),
            r = h * (0.248 - 0.035 * k)
          column([x, y, z], [x, y + 0.475 * h, z], r, 0, pal.pine, 6)
          if (config.scene === 'alpine')
            column([x, y + 0.15 * h, z], [x, y + 0.499 * h, z], 0.76 * r, 0, pal.snow, 6)
        }
      }
      const windowColor = night ? '#ffe197' : metal
      if (kind === 'mill') {
        column([0, 0.01, 0], [0, 2.94, 0], 0.73, 0.47, pal.wall, 11)
        column([0, 2.86, 0], [0, 3.7, 0], 0.76, 0, pal.roof, 11)
        box([0, 0.52, 0.716], [0.38, 1, 0.109], metal)
        box([0, 1.75, 0.588], [0.28, 0.41, 0.11], windowColor, identity, night ? 1 : 0)
      }
      if (kind === 'village' || kind === 'mill') {
        for (const [x, z] of kind === 'mill'
          ? [[1.42, -0.65]]
          : [
              [0.9, -0.74],
              [-0.7, 0.16],
            ]) {
          box([x, 0.65, z], [1.52, 1.31, 1.27], pal.wall)
          for (const d of [-1, 1]) {
            box([x + 0.415 * d, 1.565, z], [1.155, 0.147, 1.6], pal.roof, rotate(-d * 0.54))
            box(
              [x + 0.44 * d, 0.77, z + 0.649],
              [0.29, 0.441, 0.037],
              windowColor,
              identity,
              night ? 0.9 : 0.05,
            )
          }
          tri([x - 0.852, 1.28, z + 0.64], [x, 1.85, z + 0.64], [x + 0.852, 1.28, z + 0.64], pal.wall)
          box([x, 0.414, z + 0.653], [0.36, 0.82, 0.075], metal)
          box([x - 0.46, 1.86, z - 0.13], [0.22, 0.79, 0.23], pal.rock)
        }
      }
      if (kind === 'beacon') {
        column([0, 0, 0], [0, 4, 0], 0.87, 0.44, ivory, 12)
        for (const y of [1, 2.61])
          column([0, y, 0], [0, y + 0.58, 0], 0.89 - y * 0.107, 0.84 - y * 0.107, pal.roof, 12)
        column([0, 3.93, 0], [0, 4.14, 0], 0.84, 0.86, dark, 12)
        column([0, 4.14, 0], [0, 5, 0], 0.54, 0.51, '#fff597', 10, 1)
        column([0, 5, 0], [0, 5.84, 0], 0.85, 0, pal.roof, 12)
        for (let i = 0; i < 6; i++) {
          const x = 0.57 * cos((i * PI) / 3),
            z = 0.57 * sin((i * PI) / 3)
          column([x, 4.1, z], [x, 5, z], 0.033, 0.033, dark, 5)
        }
      }
      const count = kind === 'forest' ? 19 : 8
      for (let i = 0; i < count; i++) {
        const a = (i * tau) / count,
          r = 1.86 + 0.98 * roll(),
          x = r * cos(a),
          z = r * sin(a) * 0.72
        if (z > 0 && abs(x) < 1.27 && kind !== 'forest') continue
        pine(x, z, 0.86 + roll() * (kind === 'forest' ? 3.6 : 1.28))
      }
      if (config.scene === 'jungle') {
        for (let i = 0; i < 7; i++) {
          const a = i * 0.68
          ball([cos(a) * 2, 0.38, sin(a) * 2], [0.21, 0.441, 0.282], i % 2 ? '#ff7286' : '#ffde69', 7)
        }
      }
    })
  }
  const islands = [island('mill'), island('beacon'), island('village'), island('forest')]
  const mountain = shape(({ column }) => {
    column([0, -12, 0], [0, 0.83, 0], 5.83, 0, pal.stone, 8)
    column([0, -2.71, 0], [0, 0.96, 0], 1.71, 0, pal.snow, 8)
  })
  const cloud = shape(({ ball }) => {
    for (const [x, y, z, r] of [
      [-2, 0, 0, 1.67],
      [-0.8, 0.63, 0.18, 1.75],
      [0.55, 0.39, 0.76, 1.59],
      [1.77, -0.14, -0.07, 1.95],
      [3, -0.21, 0.34, 1.14],
    ])
      ball([x, y, z], [r * 1.56, r * 0.79, r], pal.cloud, 7, 0.26)
  })
  const balloon = shape(({ ball, box, column }) => {
    ball([0, 0, 0], [1.03, 1.24, 1.03], pal.roof, 12)
    for (let i = 0; i < 6; i++)
      ball(
        [0.54 * cos((i * PI) / 3), 0.045, 0.54 * sin((i * PI) / 3)],
        [0.556, 1.135, 0.556],
        i % 2 ? gold : ivory,
        8,
      )
    column([0, -1.38, 0], [0, -0.85, 0], 0.22, 0.65, red)
    box([0, -1.87, 0], [0.56, 0.45, 0.51], '#875634')
    for (const side of [-1, 1]) column([side * 0.22, -1.7, 0], [side * 0.28, -1.21, 0], 0.026, 0.026, dark, 5)
  })
  const compass = shape(({ tri }) => {
    tri([-0.142, 0, 0], [0.142, 0, 0], [0, 0.26, 0], gold, 0.9)
    tri([-0.142, 0, 0], [0.142, 0, 0], [0, -0.26, 0], ivory, 0.9)
  })
  const range = 92
  const islandRows = Array.from({ length: 12 }, (_, i) => {
    const side = i % 2 ? -1 : 1,
      k = (i + (night ? 2 : 0)) % 4
    const kind = config.scene === 'alpine' && i % 3 === 0 ? 3 : k
    return {
      x: side * (6.96 + 2.46 * roll()),
      y: roll() * 3.7 - 2.32,
      z: -10 - i * 7.5,
      kind,
      k: 0.73 + roll() * 0.49,
    }
  })
  islandRows[0] = { x: -6.46, y: -1.2, z: -11, kind: config.scene === 'alpine' ? 3 : 0, k: 1.04 }
  islandRows[1] = { x: 6.84, y: -1.71, z: -16.41, kind: config.scene === 'jungle' ? 2 : 1, k: 1.03 }
  const cloudRows = Array.from({ length: 64 }, (_, i) => ({
    x: (roll() - 0.5) * 50,
    y: -6.69 - roll() * 5,
    z: (-i * range) / 64,
    k: 1 + roll() * 1.85,
  }))
  const ridge = Array.from({ length: 23 }, (_, i) => ({
    x: (i - 11) * 4.85,
    y: 1 + roll() * 8,
    z: -50 - roll() * 33,
    k: 0.88 + roll() * 1.65,
  }))
  const wind = Array.from({ length: 84 }, (_, i) => ({
    x: (roll() - 0.5) * 18,
    y: -3.7 + roll() * 10,
    z: -roll() * 41,
    k: roll(),
  }))

  const bgUniform = (program, name, p) => gl.uniform3fv(program[name], rgb(p))
  gl.useProgram(sky.handle)
  bgUniform(sky, 'zenith', pal.zenith)
  bgUniform(sky, 'horizon', pal.edge)
  bgUniform(sky, 'low', pal.low)
  bgUniform(sky, 'sun', pal.sun)
  gl.uniform1i(sky.stars, night ? 1 : 0)
  gl.useProgram(lit.handle)
  bgUniform(lit, 'fog', pal.edge)
  bgUniform(lit, 'key', night ? '#d2d0ff' : '#fff0d8')
  bgUniform(lit, 'fill', night ? '#8186bd' : '#b6cbe0')
  gl.uniform1f(lit.diffuse, night ? 0.39 : 0.58)
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  let lastWidth = 0
  const gradient = (a, b) => {
    const ramp = canvas.getContext('2d').createLinearGradient(0, 0, 0, 640)
    ramp.addColorStop(0, a)
    ramp.addColorStop(0.32, '#10203f00')
    ramp.addColorStop(0.67, '#10203f00')
    ramp.addColorStop(1, b)
    return ramp
  }
  const contrast = gradient('#121737e0', '#10142ed6')
  const trails = [[], []]
  const cycle = (z, offset, size) => z + offset - size * Math.floor((z + offset + size - 8) / size)
  const cameraDistance = config.camera === 'near' ? 6.91 : config.camera === 'wide' ? 9.66 : 8.13
  let previousTime = 0
  function show(ctx, s) {
    const { intro, x, y, roll: bank, pitch, targets, elapsed, progress, flight, flash } = s
    if (lastWidth !== canvas.clientWidth) {
      lastWidth = canvas.clientWidth
      target.width = clamp(Math.round(lastWidth * min(devicePixelRatio, 1.5)), 390, 720)
      target.height = Math.round((target.width * 640) / 420)
      gl.viewport(0, 0, target.width, target.height)
    }
    const time = reduced ? 0 : elapsed
    const sway = reduced ? 0 : sin(time * 0.53) * 0.08
    const speedBlur = max(0, flash)
    const eye = intro
      ? [1.42 + sin(time * 0.48) * 0.67, 2.21, 6.16]
      : [x * 0.71 + sway, 2.65 + y * 0.61, cameraDistance]
    const tilt =
      Math.atan2(eye[1] - y, cameraDistance) -
      Math.atan(((72 - y * 14) * Math.tan((config.fov * PI) / 360)) / 320)
    const look = intro ? [0, 0.81, -2.16] : [x * 0.46, eye[1] - (cameraDistance + 8.5) * Math.tan(tilt), -8.5]
    const forward = unit(sub(look, eye)),
      horizon = unit(cross(forward, [0, 1, 0])),
      vertical = cross(horizon, forward)
    const rollCamera = reduced ? 0 : bank * 0.084
    const right = add(scale(horizon, cos(rollCamera)), scale(vertical, sin(rollCamera)))
    const up = add(scale(horizon, -sin(rollCamera)), scale(vertical, cos(rollCamera)))
    const axes = [...right, ...up, ...forward]
    const f = 1 / Math.tan(((intro ? 59 : config.fov + (reduced ? 0 : 3.4 * speedBlur)) * PI) / 360)
    const lens = [(f * 640) / 420, f]
    function project(p) {
      const v = sub(p, eye),
        d = dot(v, forward)
      return {
        x: 210 + (320 * f * dot(v, right)) / d,
        y: 320 - (320 * f * dot(v, up)) / d,
        scale: (320 * f) / d,
        z: d,
      }
    }
    function rig(program) {
      gl.useProgram(program.handle)
      gl.uniformMatrix3fv(program.axes, false, axes)
      gl.uniform2fv(program.lens, lens)
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.bindVertexArray(null)
    rig(sky)
    gl.uniform1f(sky.clock, time)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    rig(lit)
    gl.uniform3fv(lit.eye, eye)
    const distance = intro ? time * 0.42 : flight
    for (const item of ridge) mountain([item.x, item.y, item.z], rotate(0, 0, 0.21, item.k))
    for (const c of cloudRows) {
      const z = cycle(c.z, distance * 0.73, range)
      if (abs(c.x) > (9 - z) * 0.52 + 7) continue
      cloud([c.x, c.y, z], rotate(0, 0, c.x, c.k))
    }
    for (const i of islandRows) {
      const z = cycle(i.z, distance, range)
      if (z > 3.4) continue
      islands[i.kind]([i.x, i.y, z], rotate(0, 0, 0, i.k))
      if (i.kind === 0) turbine([i.x, i.y + 2.52 * i.k, z + 0.66 * i.k], rotate(time * 0.54, 0, 0, i.k))
    }
    for (let i = 0; i < 4; i++) {
      const z = cycle(-27 - i * 19, distance * 0.66, range)
      if (z > -6) continue
      balloon(
        [(i % 2 ? 1 : -1) * (3.3 + i * 1.4), 4.63 + i * 0.89 + 0.32 * sin(time * 0.76 + i), z],
        rotate(0, 0, 0.1 * i, 0.87 + sin(i) * 0.32),
      )
    }
    // Sky guide beacons help judge depth without flattening the gates to screen space.
    for (let i = 0; i < 17; i++) {
      const z = cycle(-i * 3.82, distance, 17 * 3.82)
      if (z > 0.72) continue
      for (const side of [-1, 1]) compass([side * 4.16, -1.4, z], rotate(0, 0, time, 0.69))
    }
    const radius = config.radius
    let next
    for (let i = targets.length - 1; i >= 0; i--) {
      const goal = targets[i],
        z = intro ? -6.9 - i * 19 : -20 * (1 - progress + i)
      const pos = [intro ? goal.x * 0.69 : goal.x, intro ? 1.42 : goal.y, z]
      const basis = rotate((reduced ? 0 : time) * 0.42, 0, 0, radius)
      if (i === 0) {
        gate(pos, basis)
        token(pos, rotate(0, 0, time * 2.4, 1.03))
        const center = project(pos)
        next = { ...center, r: radius * center.scale }
      } else farGate(pos, basis)
    }
    const pos = intro ? [0, 0.23 + 0.085 * sin(time * 1.6), 0] : [x, y + 0.041 * sin(time * 3.6), 0]
    const rotation = rotate(
      intro ? 0.11 + 0.14 * sin(time * 0.76) : bank,
      intro ? -0.023 : pitch,
      intro ? -0.31 + 0.16 * sin(time * 0.63) : -bank * 0.18,
      intro ? 1.14 : 1,
    )
    craft(pos, rotation)
    for (const side of [-1, 1]) {
      const center = add(pos, mul(rotation, [side * 0.627, 0, -0.69]))
      const rotorTilt = rotate(reduced ? 0 : time * 28, 0, 0, intro ? 1.14 : 1)
      const m = [0, 1, 2].flatMap((i) => mul(rotation, rotorTilt.slice(i * 3, i * 3 + 3)))
      rotor(center, m)
    }
    gl.bindVertexArray(null)
    ctx.drawImage(target, 0, 0, 420, 640)
    ctx.fillStyle = contrast
    ctx.fillRect(0, 0, 420, 640)
    function glow(x, y, r, tint) {
      if (!Number.isFinite(x + y + r) || r < 0.01) return
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r)
      gradient.addColorStop(0, tint + 'f2')
      gradient.addColorStop(0.32, tint + '6d')
      gradient.addColorStop(1, tint + '00')
      ctx.fillStyle = gradient
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const d = project(pos)
    glow(next.x, next.y, next.r * 0.44, '#ffcb53')
    for (const side of [-1, 1]) {
      const engine = project(add(pos, mul(rotation, [side * 0.627, 0.01, 0.307])))
      glow(engine.x, engine.y, 25 + speedBlur * 9, '#64dfff')
      if (!reduced) {
        const prev = trails[side === 1 ? 1 : 0]
        if (elapsed < previousTime || intro) prev.length = 0
        if (!intro) {
          prev.unshift({ x: engine.x, y: engine.y, t: elapsed })
          while (prev.length > 1 && elapsed - prev.at(-1).t > 0.37) prev.pop()
          for (let i = 1; i < prev.length; i++) {
            const v = prev[i],
              u = prev[i - 1],
              z = i / prev.length
            ctx.strokeStyle = 'rgba(179,241,255,' + 0.46 * (1 - z) + ')'
            ctx.lineWidth = 5 * (1 - z) + 0.4
            ctx.beginPath()
            ctx.moveTo(u.x + side * (i - 1) * 0.47, u.y + (elapsed - u.t) * 204)
            ctx.lineTo(v.x + side * i * 0.47, v.y + (elapsed - v.t) * 204)
            ctx.stroke()
          }
        }
      }
    }
    previousTime = elapsed
    for (const item of wind) {
      const z = cycle(item.z, distance, 41),
        v = project([item.x, item.y, z])
      if (v.z < 2 || v.x < 0 || v.x > 420 || v.y < 0 || v.y > 640) continue
      const size = clamp(v.scale * 0.016, 0.35, 1.6)
      ctx.fillStyle = night ? '#ffe7baab' : '#ffffff9d'
      ctx.fillRect(v.x, v.y, size, size * (config.scene === 'alpine' ? 1.8 : 1))
    }
    if (!intro && !reduced && speedBlur > 0.02) {
      ctx.strokeStyle = 'rgba(255,227,132,' + speedBlur * 0.9 + ')'
      ctx.lineWidth = 4 * speedBlur + 1
      ctx.beginPath()
      ctx.arc(d.x, d.y, 60 + 220 * (1 - speedBlur), 0, tau)
      ctx.stroke()
    }
    ctx.restore()
    return next
  }
  function dispose() {
    for (const { buffer, vao } of resources) {
      gl.deleteBuffer(buffer)
      gl.deleteVertexArray(vao)
    }
    gl.deleteProgram(lit.handle)
    gl.deleteProgram(sky.handle)
  }
  return { show, dispose, triangles }
}
