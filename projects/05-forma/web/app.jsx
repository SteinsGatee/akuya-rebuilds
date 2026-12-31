import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  ChevronDown,
  ChevronRight,
  Circle,
  Download,
  FileUp,
  Frame,
  Hexagon,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  RotateCw,
  Squircle,
  Trash2,
  View,
} from 'lucide-react'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import '@fontsource-variable/space-grotesk/index.css'
import CountUp from './CountUp'
import { viewport } from './preview'
import { openKernel } from './index'
import hub from '../examples/hub.json'
import bracket from '../examples/clip.json'
import './studio.css'

const plate = {
  features: [
    { op: 'add', z: [0, 8], profile: { kind: 'box', size: [86, 45], radius: 7 } },
    { op: 'cut', z: [-1, 10], profile: { kind: 'box', size: [50, 12], radius: 6 } },
    {
      op: 'cut',
      z: [-1, 10],
      profile: { kind: 'circle', radius: 3.6 },
      at: [
        [-34, 0],
        [34, 0],
      ],
    },
    { op: 'cut', z: [5, 10], profile: { kind: 'box', size: [60, 26], radius: 9 } },
  ],
}
const dial = {
  features: [
    { op: 'add', z: [0, 7], profile: { kind: 'circle', radius: 35, segments: 96 } },
    { op: 'add', z: [7, 14], profile: { kind: 'circle', radius: 15 } },
    { op: 'cut', z: [-1, 15], profile: { kind: 'circle', radius: 8, segments: 6 } },
    {
      op: 'cut',
      z: [-1, 9],
      profile: { kind: 'circle', radius: 6 },
      at: Array.from({ length: 8 }, (_, i) => [
        25 * Math.cos((i * Math.PI) / 4),
        25 * Math.sin((i * Math.PI) / 4),
      ]),
    },
  ],
}
const presets = { 轴承法兰: hub, 开槽支架: bracket, 导轨底板: plate, 分度盘: dial }
const palette = {
  海蓝: '#297ba2',
  黄铜: '#d18c27',
  白铝: '#b4c1c6',
  松绿: '#317d68',
  红铜: '#bf5533',
  石墨: '#35424c',
}
const names = {
  box: '矩形',
  circle: '圆形',
  polygon: '多边形',
  add: '加料',
  cut: '切除',
  intersect: '取交集',
}
const icons = { box: Squircle, circle: Circle, polygon: Hexagon }
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const pretty = (recipe) => JSON.stringify(recipe, null, 2)

function Metric({ name, value, unit }) {
  const [motion, setMotion] = useState(!reduced.matches)
  useEffect(() => {
    const change = () => setMotion(!reduced.matches)
    reduced.addEventListener('change', change)
    return () => reduced.removeEventListener('change', change)
  }, [])
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        {motion ? <CountUp to={Math.round(value)} duration={0.45} /> : Math.round(value)} <span>{unit}</span>
      </dd>
    </div>
  )
}

function NumberBox({ label, value, onValue, min = -50000, max = 50000 }) {
  const [draft, setDraft] = useState(null)
  function commit() {
    if (draft?.trim() && Number.isFinite(+draft) && +draft >= min && +draft <= max && +draft !== value)
      onValue(+draft)
    setDraft(null)
  }
  return (
    <label className="numeric">
      {label}
      <input
        aria-label={label}
        type="number"
        step="any"
        value={draft ?? String(value)}
        min={min}
        max={max}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
    </label>
  )
}

function Feature({ feature, index, show, select, edit, discard }) {
  const { profile, z, op } = feature
  const Icon = icons[profile.kind]
  const field = (label, value, apply, min, max) => (
    <NumberBox
      key={label}
      label={label}
      value={value}
      min={min}
      max={max}
      onValue={(n) => edit((f) => apply(f, n))}
    />
  )
  return (
    <li className={show ? 'editing' : ''}>
      <button className="row" aria-expanded={show} onClick={select}>
        <span className={'op ' + op}>
          <Icon size={17} />
        </span>
        <span>
          {names[op]}
          {names[profile.kind]} {feature.at?.length > 1 ? ' × ' + feature.at.length : ''}
        </span>
        <small>{Number((z[1] - z[0]).toFixed(4))} mm</small>
        {show ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
      </button>
      {show && (
        <div className="editor">
          <div className="dimensions">
            {profile.kind === 'box' && (
              <>
                {field('长度', profile.size[0], (f, n) => (f.profile.size[0] = n), 0.001)}
                {field('宽度', profile.size[1], (f, n) => (f.profile.size[1] = n), 0.001)}
                {field('圆角', profile.radius || 0, (f, n) => (f.profile.radius = n), 0)}
              </>
            )}
            {profile.kind === 'circle' && (
              <>
                {field('半径', profile.radius, (f, n) => (f.profile.radius = n), 0.001)}
                {field('分段', profile.segments || 64, (f, n) => (f.profile.segments = n), 3, 512)}
              </>
            )}
            {field('底面 Z', z[0], (f, n) => (f.z[0] = n))}
            {field('顶面 Z', z[1], (f, n) => (f.z[1] = n))}
            {field('旋转 °', feature.rotate || 0, (f, n) => (f.rotate = n))}
            {(!feature.at || feature.at.length === 1) &&
              [0, 1].map((i) =>
                field('中心 ' + (i ? 'Y' : 'X'), feature.at?.[0][i] || 0, (f, n) => {
                  f.at ??= [[0, 0]]
                  f.at[0][i] = n
                }),
              )}
          </div>
          <div className="manage">
            <select aria-label="运算方式" value={op} onChange={(e) => edit((f) => (f.op = e.target.value))}>
              <option value="add">加料</option>
              <option value="cut">切除</option>
              <option value="intersect">取交集</option>
            </select>
            <button aria-label={'删除第 ' + (index + 1) + ' 步'} onClick={discard}>
              <Trash2 size={15} />
              删除
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

function download(name, content, type) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type }))
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

function App() {
  const [kernel, setKernel] = useState(null)
  const [record, setRecord] = useState({ name: '轴承法兰', recipe: hub })
  const { recipe, name } = record
  const [undo, setUndo] = useState([]),
    [redo, setRedo] = useState([])
  const [step, setStep] = useState(0)
  const [view, setView] = useState('参数')
  const [color, setColor] = useState('海蓝'),
    [edges, setEdges] = useState(true),
    [dims, setDims] = useState(true)
  const [raw, setRaw] = useState(pretty(hub))
  const [error, setError] = useState('')
  const [format, setFormat] = useState('stl')
  const [place, setPlace] = useState('')
  const [data, setData] = useState(null)
  const canvas = useRef(),
    labels = useRef(),
    stage = useRef(),
    file = useRef()
  useEffect(() => {
    let alive = true
    const match = matchMedia('(prefers-reduced-motion: no-preference)')
    let lenis
    function scroll() {
      lenis?.destroy()
      if (match.matches) lenis = new Lenis({ autoRaf: true })
    }
    scroll()
    match.addEventListener('change', scroll)
    async function init() {
      const core = await openKernel()
      if (!alive) return
      const result = core.build(hub)
      setKernel(core)
      setData(result)
      stage.current = viewport(canvas.current, labels.current)
      stage.current.style(palette['海蓝'], true)
      stage.current.display(result)
    }
    init().catch((err) => setError('加载失败，请检查 WebGL 2 和 WebAssembly。' + err.message))
    return () => {
      alive = false
      stage.current?.dispose()
      lenis?.destroy()
      match.removeEventListener('change', scroll)
    }
  }, [])
  useEffect(() => stage.current?.style(palette[color], edges), [color, edges])
  function show(next) {
    try {
      const result = kernel.build(next.recipe)
      stage.current?.display(result)
      setData(result)
      setRecord(next)
      setRaw(pretty(next.recipe))
      setError('')
      return true
    } catch (err) {
      const message = err.message
        .replace('invalid rectangle size or corner radius', '圆角半径不能超过短边的一半，请检查长宽和圆角')
        .replace('z must increase', '顶面 Z 要高于底面 Z')
        .replace('the result is empty', '当前操作会把零件全部切掉')
        .replace(/feature (\d+): /, '第 $1 步，')
      setError(message)
      return false
    }
  }
  function change(recipe, nextName = name) {
    if (!kernel) return false
    if (!show({ recipe, name: nextName })) return false
    setUndo((old) => [...old.slice(-39), record])
    setRedo([])
    return true
  }
  function move(back) {
    const list = back ? undo : redo
    if (!list.length || !show(list.at(-1))) return
    if (back) {
      setUndo(list.slice(0, -1))
      setRedo((old) => [...old, record])
    } else {
      setRedo(list.slice(0, -1))
      setUndo((old) => [...old, record])
    }
    setStep((index) => Math.min(index, list.at(-1).recipe.features.length - 1))
  }
  function startPlace(kind) {
    const next = place === kind ? '' : kind
    setPlace(next)
    setError('')
    if (next) {
      canvas.current.focus({ preventScroll: true })
      canvas.current.scrollIntoView({ block: 'center' })
    }
  }
  function placeKey(e) {
    if (!place) return
    if (e.key === 'Escape') setPlace('')
    if (e.key === 'Enter') {
      const r = canvas.current.getBoundingClientRect()
      pick({
        clientX: r.left + r.width / 2 + Math.min(r.width, r.height) * 0.25,
        clientY: r.top + r.height / 2,
      })
    }
  }
  function pick(e) {
    if (!place) return
    const point = stage.current.hit(e.clientX, e.clientY)
    if (!point) {
      setError('请点在零件的实体表面')
      return
    }
    const center = point.slice(0, 2)
    const op = place
    const next = structuredClone(recipe)
    const z = data.report.max_mm[2]
    next.features.push({
      op,
      at: [center],
      profile: {
        kind: op === 'cut' ? 'circle' : 'box',
        ...(op === 'cut' ? { radius: 3 } : { size: [22, 12], radius: 2 }),
      },
      z: op === 'cut' ? [data.report.min_mm[2] - 1, z + 1] : [point[2] - 1, point[2] + 3],
    })
    if (change(next)) {
      setStep(next.features.length - 1)
      setPlace('')
      setTimeout(() => document.querySelector('.editing')?.scrollIntoView({ block: 'nearest' }), 0)
    }
  }
  function parse(text, fileName) {
    try {
      if (change(JSON.parse(text), fileName)) setStep(0)
    } catch (err) {
      setError('JSON 格式错误，' + err.message)
    }
  }
  async function save() {
    if (format === 'json') download(name + '.json', pretty(recipe), 'application/json')
    else if (format === 'png') download(name + '.png', await stage.current.png())
    else {
      const types = { glb: 'model/gltf-binary', '3mf': 'model/3mf', stl: 'model/stl', obj: 'model/obj' }
      download(name + '.' + format, kernel.build(recipe, format, palette[color]), types[format])
    }
  }
  const report = data?.report
  return (
    <main>
      <header>
        <div className="brand">
          <svg viewBox="0 0 36 36" aria-hidden="true">
            <path d="M18 2 34 10 18 18 2 10Z" fill="#ed5c33" />
            <path d="m2 14 16 8 16-8v6l-16 8-16-8zm0 10 16 8 16-8v4l-16 8-16-8z" fill="#263b44" />
          </svg>
          Cutplane
        </div>
        <span className="scope">零件工作台</span>
        <div className="history">
          <button title="撤销" aria-label="撤销" disabled={!undo.length} onClick={() => move(true)}>
            <RotateCcw />
          </button>
          <button title="重做" aria-label="重做" disabled={!redo.length} onClick={() => move(false)}>
            <RotateCw />
          </button>
        </div>
        <div className="outputs">
          <button className="load" disabled={!kernel} onClick={() => file.current.click()}>
            <FileUp />
            导入 JSON
          </button>
          <input
            hidden
            ref={file}
            aria-label="导入零件"
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files[0]
              if (f) parse(await f.text(), f.name.replace(/\.json$/i, ''))
              e.target.value = ''
            }}
          />
          <select aria-label="文件格式" value={format} onChange={(e) => setFormat(e.target.value)}>
            {['stl', 'obj', 'glb', '3mf', 'json', 'png'].map((key) => (
              <option key={key} value={key}>
                {key.toUpperCase()}
              </option>
            ))}
          </select>
          <button className="save" disabled={!kernel} onClick={save}>
            <Download />
            导出
          </button>
        </div>
      </header>
      <div className="work">
        <aside data-lenis-prevent>
          <label className="preset">
            零件示例
            <select
              aria-label="零件示例"
              value={name}
              disabled={!kernel}
              onChange={(e) => {
                if (change(presets[e.target.value], e.target.value)) {
                  setStep(0)
                  stage.current?.setView('iso')
                }
              }}
            >
              {!Object.hasOwn(presets, name) && <option value={name}>{name}</option>}
              {Object.keys(presets).map((key) => (
                <option key={key}>{key}</option>
              ))}
            </select>
          </label>
          <div className="tabs">
            {['参数', 'JSON'].map((item) => (
              <button
                key={item}
                aria-pressed={view === item}
                onClick={() => {
                  setView(item)
                  setError('')
                }}
              >
                {item}
              </button>
            ))}
          </div>
          {error && <p role="alert">{error}。已保留上一个有效模型。</p>}
          {view === '参数' ? (
            <>
              <ol>
                {recipe.features.map((feature, i) => (
                  <Feature
                    key={i}
                    index={i}
                    feature={feature}
                    show={step === i}
                    select={() => setStep(i === step ? -1 : i)}
                    edit={(operation) => {
                      const next = structuredClone(recipe)
                      operation(next.features[i])
                      change(next)
                    }}
                    discard={() => {
                      const next = structuredClone(recipe)
                      next.features.splice(i, 1)
                      if (change(next)) setStep(-1)
                    }}
                  />
                ))}
              </ol>
              <div className="insert">
                <button disabled={!data} aria-pressed={place === 'add'} onClick={() => startPlace('add')}>
                  <Plus />
                  加凸台
                </button>
                <button disabled={!data} aria-pressed={place === 'cut'} onClick={() => startPlace('cut')}>
                  <Minus />
                  开圆孔
                </button>
              </div>
            </>
          ) : (
            <div className="source">
              <textarea
                spellCheck={false}
                aria-label="JSON 配方"
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
              />
              <button disabled={!kernel} onClick={() => parse(raw, '编辑的零件')}>
                应用配方
              </button>
            </div>
          )}
        </aside>
        <section className="desk">
          <div className="look">
            <h1>{name}</h1>
            <div className="views">
              {[
                ['iso', '等轴测'],
                ['top', '俯视'],
                ['front', '正视'],
                ['side', '右视'],
              ].map(([id, title], i) => (
                <button key={id} onClick={() => stage.current?.setView(id)}>
                  {i === 0 && <Box />}
                  {title}
                </button>
              ))}
            </div>
          </div>
          <div className="stage" data-lenis-prevent>
            {!data && (
              <div className="loading">
                <Loader2 />
                正在构建网格
              </div>
            )}
            <canvas
              ref={canvas}
              className={place ? 'placing' : ''}
              onClick={pick}
              onKeyDown={placeKey}
              tabIndex="0"
              aria-label="三维预览，拖动或用方向键旋转，滚轮或加减键缩放，Home 重置"
            />
            <svg
              ref={labels}
              className="labels"
              aria-hidden="true"
              style={{ visibility: dims ? 'visible' : 'hidden' }}
            >
              {[0, 1, 2].map((i) => (
                <g key={i}>
                  <path />
                  <g>
                    <rect x="-24" y="-11" width="48" height="22" rx="4" />
                    <text textAnchor="middle" y="4" />
                  </g>
                </g>
              ))}
            </svg>
          </div>
          {place && (
            <div className="aim" role="status">
              点击零件上的{place === 'cut' ? '孔位' : '凸台中心'}
              <button onClick={() => setPlace('')}>取消</button>
            </div>
          )}
          <div className="choices">
            <div className="palette">
              {Object.entries(palette).map(([key, hex]) => (
                <button
                  key={key}
                  title={key}
                  aria-label={key}
                  aria-pressed={color === key}
                  onClick={() => setColor(key)}
                >
                  <i style={{ background: hex }} />
                </button>
              ))}
            </div>
            <div className="toggles">
              <button aria-pressed={dims} onClick={() => setDims(!dims)}>
                <Frame />
                尺寸
              </button>
              <button aria-pressed={edges} onClick={() => setEdges(!edges)}>
                <View />
                轮廓
              </button>
            </div>
          </div>
          <footer>
            <div className="checked">
              {report && (
                <>
                  <span />
                  闭合实体
                </>
              )}
            </div>
            {report && (
              <dl>
                <Metric name="体积" value={report.volume_mm3} unit="mm³" />
                <Metric name="表面积" value={report.area_mm2} unit="mm²" />
                <Metric name="三角面" value={report.triangles} unit="" />
              </dl>
            )}
            <span className="units">单位 mm</span>
          </footer>
        </section>
      </div>
    </main>
  )
}
createRoot(document.getElementById('root')).render(<App />)
