import React, { useEffect, useState, useRef, useMemo } from 'react'
import { zipSync, strToU8 } from 'fflate'
import { catalog, palettes, getEffect } from './index.js'
import { createAct, actFor, moves, anchors, layer, bake, recipe, validate } from './composition.js'
import { sourceFor, audit, atlas, gif } from './media.js'

const all = catalog()
const names = { stage: '舞台中心', head: '头部', chest: '胸口', hand: '手部', foot: '脚下', target: '目标' }
const actions = { cast: '施法', sweep: '挥击', dash: '冲刺', vault: '跳起' }
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

function number(value, min, max) {
  return Math.max(min, Math.min(max, Math.round(value)))
}
function Numeric({ label, value, min, max, set }) {
  const [text, update] = useState(String(value))
  useEffect(() => update(String(value)), [value])
  function apply() {
    const n = number(+text, min, max)
    set(n)
    update(String(n))
  }
  return (
    <label>
      {label}
      <input
        type="number"
        value={text}
        min={min}
        max={max}
        onChange={(e) => update(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
    </label>
  )
}
function slider(label, value, min, max, step, set) {
  return (
    <label>
      {label}
      <output>{value}</output>
      <input
        aria-label={label}
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => set(+e.target.value)}
      />
    </label>
  )
}
function checkbox(label, value, set) {
  return (
    <label>
      <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  )
}
function select(label, value, entries, set) {
  return (
    <label>
      {label}
      <select aria-label={label} value={value} onChange={(e) => set(e.target.value)}>
        {entries.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}
const json = (data) => JSON.stringify(data, null, 2) + '\n'
async function pack(spec, name) {
  const sheet = bake(spec)
  const canvas = document.createElement('canvas')
  canvas.width = sheet.width
  canvas.height = sheet.height
  canvas.getContext('2d').putImageData(new ImageData(sheet.pixels, sheet.width, sheet.height), 0, 0)
  const png = await new Promise((resolve) => canvas.toBlob(resolve))
  const files = {}
  files[name + '.png'] = new Uint8Array(await png.arrayBuffer())
  files[name + '.json'] = strToU8(json(atlas(sheet, name)))
  files[name + '.fx.json'] = strToU8(json(spec))
  return new Blob([zipSync(files)], { type: 'application/zip' })
}

export function Composer({ fx, options, close, save }) {
  const dialog = useRef(null),
    canvas = useRef(null),
    file = useRef(null)
  const [spec, update] = useState(() => recipe(fx.id, options))
  const [selected, selectLayer] = useState(0)
  const [playing, play] = useState(!reduced.matches)
  const [frame, seek] = useState(8)
  const [message, report] = useState('')
  const [work, busy] = useState(false)
  const current = spec.layers[selected]
  const act = useMemo(() => createAct(spec), [spec])
  const filename = spec.name.replace(/[^\p{L}\p{N}_-]+/gu, '-')
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    const change = () => play(!reduced.matches)
    reduced.addEventListener('change', change)
    return () => {
      node.close()
      reduced.removeEventListener('change', change)
    }
  }, [])
  useEffect(() => {
    if (!playing) return
    const handle = setInterval(() => seek((value) => (value + 1) % spec.frames), 1000 / spec.fps)
    return () => clearInterval(handle)
  }, [playing, spec.fps, spec.frames])
  useEffect(() => {
    const node = canvas.current
    act.seek(frame)
    node.getContext('2d').putImageData(new ImageData(act.pixels(), spec.width, spec.height), 0, 0)
    const [x, y] = reduced.matches ? [0, 0] : act.shake
    node.style.transform = 'translate(' + (100 * x) / spec.width + '%,' + (100 * y) / spec.height + '%)'
  }, [act, frame, spec])
  function swap(data) {
    validate(data)
    selectLayer(0)
    seek(Math.floor(data.frames * 0.35))
    update(data)
    report('')
  }
  function change(patch) {
    update((prev) => ({ ...prev, ...patch }))
    report('')
  }
  function edit(patch) {
    change({ layers: spec.layers.map((row, i) => (i === selected ? { ...row, ...patch } : row)) })
  }
  async function open(event) {
    try {
      const source = event.target.files[0]
      if (source) swap(JSON.parse(await source.text()))
    } catch (e) {
      report(e.message)
    } finally {
      event.target.value = ''
    }
  }
  function add() {
    selectLayer(spec.layers.length)
    change({
      layers: [...spec.layers, layer('sparkler', 0, spec.frames, { x: spec.width / 2, y: spec.height / 2 })],
    })
  }
  function remove() {
    selectLayer(Math.max(0, selected - 1))
    change({ layers: spec.layers.filter((_, i) => i !== selected) })
  }
  function reorder(direction) {
    const list = [...spec.layers]
    const item = list.splice(selected, 1)[0]
    list.splice(selected + direction, 0, item)
    change({ layers: list })
    selectLayer(selected + direction)
  }
  async function output(format) {
    busy(true)
    try {
      if (format === 'zip') save(filename + '.zip', await pack(spec, filename))
      if (format === 'json') save(filename + '.fx.json', new Blob([json(spec)], { type: 'application/json' }))
      if (format === 'gif')
        save(filename + '.gif', new Blob([await gif(sourceFor(spec))], { type: 'image/gif' }))
      if (format === 'audit') {
        const result = audit(sourceFor(spec))
        report(
          '空白 ' +
            result.blank +
            ' 帧，触边 ' +
            result.border +
            ' 帧，首尾变化是帧间平均变化的 ' +
            result.seamRatio +
            ' 倍。',
        )
      }
    } catch (e) {
      report(e.message)
    } finally {
      busy(false)
    }
  }

  return (
    <dialog ref={dialog} onCancel={close} data-lenis-prevent className="composer">
      <div className="compose-top">
        <h2>特效编排</h2>
        <input ref={file} hidden type="file" accept=".json" onChange={open} />
        <button onClick={() => file.current.click()}>导入配方</button>
        <button onClick={close}>关闭</button>
      </div>
      <div className="columns">
        <section>
          {select(
            '载入动作',
            Object.entries(moves).find(([, v]) => v.name === spec.name)?.[0] || '',
            [['', '当前素材'], ...Object.entries(moves).map(([k, m]) => [k, m.name])],
            (id) => swap(id ? actFor(id) : recipe(fx.id, options)),
          )}
          <div className="stage composition-stage">
            <canvas ref={canvas} aria-label="合成预览" width={spec.width} height={spec.height} />
          </div>
          <div className="timeline">
            <button onClick={() => play(!playing)}>{playing ? '暂停编排' : '播放编排'}</button>
            <input
              aria-label="编排帧"
              type="range"
              min={0}
              max={spec.frames - 1}
              value={frame}
              onChange={(e) => {
                play(false)
                seek(+e.target.value)
              }}
            />
            <code>
              {frame}/{spec.frames - 1}
            </code>
          </div>
          <div className="actor-row">
            {checkbox('角色', spec.actor, (actor) => change({ actor }))}
            {checkbox('目标', spec.target, (target) => change({ target }))}
            {checkbox('循环导出', spec.loop, (loop) => change({ loop }))}
            {select('招式', spec.action, Object.entries(actions), (action) => change({ action }))}
          </div>
          <div className="tracks">
            {spec.layers.map((l, i) => (
              <button key={i} onClick={() => selectLayer(i)} aria-pressed={selected === i}>
                <span>
                  {i + 1} · {getEffect(l.id).name}
                </span>
                <span>
                  <i
                    style={{
                      left: (100 * l.start) / spec.frames + '%',
                      width: (100 * (l.end - l.start)) / spec.frames + '%',
                      opacity: l.mute ? 0.3 : 1,
                    }}
                  />
                  <b style={{ left: (100 * frame) / spec.frames + '%' }} />
                </span>
              </button>
            ))}
          </div>
          <div className="compose-actions">
            <button onClick={add} disabled={spec.layers.length >= 16}>
              ＋ 添加图层
            </button>
            <button onClick={() => reorder(-1)} disabled={!selected}>
              上移
            </button>
            <button onClick={() => reorder(1)} disabled={selected === spec.layers.length - 1}>
              下移
            </button>
            <button onClick={remove} disabled={spec.layers.length === 1}>
              删除
            </button>
          </div>
          <div className="compose-actions">
            <button disabled={work} className="primary" onClick={() => output('zip')}>
              导出图集 ZIP
            </button>
            <button disabled={work} onClick={() => output('gif')}>
              动图 GIF
            </button>
            <button disabled={work} onClick={() => output('json')}>
              配方 JSON
            </button>
            <button disabled={work} onClick={() => output('audit')}>
              检查
            </button>
          </div>
          <p role="status">{message}</p>
        </section>
        <section key={selected}>
          <div className="layer-title">
            <b>图层 {selected + 1}</b>
            {checkbox('隐藏', current.mute, (mute) => edit({ mute }))}
            {checkbox('镜像', current.flip, (flip) => edit({ flip }))}
            {checkbox('逆放', current.reverse, (reverse) => edit({ reverse }))}
          </div>
          {select(
            '素材',
            current.id,
            all.map((f) => [f.id, f.category + ' / ' + f.name + ' · ' + f.id]),
            (id) => edit({ id, palette: undefined }),
          )}
          <div className="paired">
            {select(
              '绘制',
              current.pass,
              [
                ['front', '角色前'],
                ['back', '角色后'],
              ],
              (pass) => edit({ pass }),
            )}
            {select(
              '锚点',
              current.anchor,
              anchors.map((v) => [v, names[v]]),
              (anchor) =>
                edit({
                  anchor,
                  x: anchor === 'stage' ? spec.width / 2 : 0,
                  y: anchor === 'stage' ? spec.height / 2 : 0,
                  toX: undefined,
                  toY: undefined,
                }),
            )}
            <Numeric
              label="开始帧"
              value={current.start}
              min={0}
              max={current.end - 1}
              set={(start) => edit({ start })}
            />
            <Numeric
              label="结束帧"
              value={current.end}
              min={current.start + 1}
              max={spec.frames}
              set={(end) => edit({ end })}
            />
            <Numeric label="起始 X" value={current.x} min={-256} max={512} set={(x) => edit({ x })} />
            <Numeric label="起始 Y" value={current.y} min={-256} max={512} set={(y) => edit({ y })} />
            <Numeric
              label="结束 X"
              value={current.toX ?? current.x}
              min={-256}
              max={512}
              set={(toX) => edit({ toX })}
            />
            <Numeric
              label="结束 Y"
              value={current.toY ?? current.y}
              min={-256}
              max={512}
              set={(toY) => edit({ toY })}
            />
            <Numeric label="种子" value={current.seed} min={0} max={999999} set={(seed) => edit({ seed })} />
            {select(
              '配色',
              typeof current.palette === 'string' ? current.palette : '',
              [['', '原配色'], ...Object.keys(palettes).map((k) => [k, k])],
              (palette) => edit({ palette: palette || undefined }),
            )}
          </div>
          <div className="sliders">
            {slider('缩放', current.scale, 0.1, 5, 0.1, (scale) => edit({ scale }))}
            {slider('角度', current.angle, -180, 180, 1, (angle) => edit({ angle }))}
            {slider('发光', current.light, 0, 3, 0.1, (light) => edit({ light }))}
            {slider('不透明度', current.opacity, 0, 1, 0.05, (opacity) => edit({ opacity }))}
            {slider('输出帧率', spec.fps, 1, 60, 1, (fps) => change({ fps }))}
          </div>
          <div className="compose-actions">
            <button
              onClick={() =>
                change({
                  hits: [...spec.hits, { at: frame, freeze: 3, shake: 2, push: 7 }].sort(
                    (a, b) => a.at - b.at,
                  ),
                })
              }
              disabled={spec.hits.some((h) => h.at === frame)}
            >
              在此帧命中
            </button>
            {spec.hits.map((h, i) => (
              <button key={i} onClick={() => change({ hits: spec.hits.filter((_, j) => i !== j) })}>
                移除 {h.at} 帧
              </button>
            ))}
          </div>
          <p>从第 0 帧开始，结束帧不计入图层。锚点选手部后，X、Y 表示相对手的位置。</p>
        </section>
      </div>
    </dialog>
  )
}
