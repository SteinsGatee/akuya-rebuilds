import { FlightQuickEdit } from './FlightEditor.jsx'
import React, { useEffect, useLayoutEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { arcade, brief, limits, modes, preset, remix, themes, validate } from './design.js'
import { playable } from './portable.js'
import engine from './engine.js?raw'
import { AnimatedContent, usePageScroll } from './Motion.jsx'
import { ProjectPanel } from './ProjectPanel.jsx'
import album from './cards.png'
import './studio.css'

const key = 'lode-arcade.draft'
const samples = ['日落跑酷，5 条命，目标 10 分', '森林迷宫，种子 211', '紫色翻牌，时限 80 秒']
function save(name, type, content) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}

const order = Object.keys(modes).sort()
const pageSize = 8
function Icon({ id }) {
  const i = order.indexOf(id)
  return (
    <span
      className="scene-art"
      aria-hidden="true"
      style={{
        backgroundImage: 'url(' + album + ')',
        backgroundPosition: (i % 5) * 25 + '% ' + Math.floor(i / 5) * 25 + '%',
      }}
    />
  )
}

function Title({ title, change }) {
  const [value, setValue] = useState(title)
  useLayoutEffect(() => setValue(title), [title])
  return (
    <input
      aria-label="游戏名"
      value={value}
      maxLength={14}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (!value.trim()) setValue(title)
        else if (value !== title) change({ title: value })
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
      }}
    />
  )
}

function Range({ label, field, spec, change, unit }) {
  const [min, max] = limits[field]
  const [draft, setDraft] = useState(spec[field])
  useLayoutEffect(() => setDraft(spec[field]), [spec, field])
  const commit = (value) => {
    if (value !== spec[field] && !change({ [field]: value })) setDraft(spec[field])
  }
  return (
    <label className="range">
      <span>{label}</span>
      <output>
        {draft}
        {unit}
      </output>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        value={draft}
        onChange={(e) => setDraft(+e.target.value)}
        onPointerUp={(e) => commit(+e.target.value)}
        onKeyUp={(e) => commit(+e.target.value)}
        onBlur={(e) => commit(+e.target.value)}
      />
    </label>
  )
}

function App() {
  usePageScroll()
  const [history, setHistory] = useState(() => {
    const saved = localStorage.getItem(key)
    return { past: [], spec: saved ? validate(JSON.parse(saved)) : preset(), future: [] }
  })
  const { spec, past, future } = history
  const [text, setText] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [model, setModel] = useState(false)
  const [available, setAvailable] = useState(false)
  const [panel, show] = useState(false)
  const [page, go] = useState(0)
  const [search, find] = useState('')
  const matches = Object.entries(modes).filter(([id, m]) =>
    (id + ' ' + m.name + ' ' + m.title).includes(search.trim().toLowerCase()),
  )
  const file = useRef(null)
  const preview = useRef(null)
  const game = playable(spec, engine)
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(spec))
  }, [spec])
  useEffect(() => {
    if (import.meta.env.DEV)
      fetch('/api-arcade-draft')
        .then((res) => res.json())
        .then((data) => setAvailable(data.available))
  }, [])
  function apply(next) {
    if (spec.mode !== next.mode) {
      find('')
      go(Math.floor(Object.keys(modes).indexOf(next.mode) / pageSize))
    }
    setError('')
    setMessage('')
    if (JSON.stringify(next) !== JSON.stringify(spec))
      setHistory({ past: [...past.slice(-39), spec], spec: next, future: [] })
    return true
  }
  function step(back) {
    setError('')
    setMessage('')
    if (back) setHistory({ past: past.slice(0, -1), spec: past.at(-1), future: [spec, ...future] })
    else setHistory({ past: [...past, spec], spec: future[0], future: future.slice(1) })
  }
  function update(fields) {
    try {
      return apply(remix(spec, fields))
    } catch (err) {
      setError(err.message)
      return false
    }
  }
  async function design(event) {
    event.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setError('')
    try {
      let draft
      if (model) {
        const response = await fetch('/api-arcade-draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ spec, instruction: text }),
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error)
        draft = validate(result.spec)
      } else draft = brief(text, spec)
      apply(draft)
      setMessage('已应用“' + draft.title + '”，可撤销。')
      setText('')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  async function load(event) {
    const f = event.target.files[0]
    if (!f) return
    try {
      apply(validate(JSON.parse(await f.text())))
      setMessage('已载入 ' + f.name)
    } catch (e) {
      setError(e.message)
    } finally {
      event.target.value = ''
    }
  }
  return (
    <>
      <header>
        <div className="brand">
          <svg width="43" height="35" viewBox="0 0 43 35" aria-hidden="true">
            <path
              d="M3 13 Q4 4 13 4H30Q39 4 40 13L43 26Q41 36 33 30L27 24H16L10 30Q1 36 0 26Z"
              fill="#9df4d4"
            />
            <path d="M12 10V20M7 15H17" stroke="#172333" strokeWidth="3" />
            <circle cx="29" cy="17" r="2.7" fill="#172333" />
            <circle cx="34" cy="12" r="2.7" fill="#172333" />
          </svg>
          小游坊 <span>LODE ARCADE</span>
        </div>
        <div className="files">
          <button className="panel-open" disabled={busy} onClick={() => show(true)}>
            项目工坊
          </button>
          <input ref={file} type="file" hidden accept=".json" onChange={load} />
          <button disabled={busy} onClick={() => file.current.click()}>
            导入
          </button>
          <button
            onClick={() => save(spec.title + '.json', 'application/json', JSON.stringify(spec, null, 2))}
          >
            保存 JSON
          </button>
          <button
            className="primary"
            onClick={() => save(spec.title + '.html', 'text/html;charset=utf-8', game)}
          >
            ↓ 导出游戏 HTML
          </button>
        </div>
      </header>
      <main>
        <section className="templates">
          <h2>
            25 种玩法{' '}
            <button className="library-open" onClick={() => show('library')}>
              100 个开局 ↗
            </button>
          </h2>
          <div className="filter">
            <input
              aria-label="搜索玩法"
              type="search"
              value={search}
              placeholder="搜索玩法"
              onChange={(e) => {
                find(e.target.value)
                go(0)
              }}
            />
            <button aria-label="前一组" disabled={!page} onClick={() => go(page - 1)}>
              ‹
            </button>
            <small>
              {page + 1}/{Math.max(1, Math.ceil(matches.length / pageSize))}
            </small>
            <button
              aria-label="后一组"
              disabled={(page + 1) * pageSize >= matches.length}
              onClick={() => go(page + 1)}
            >
              ›
            </button>
          </div>
          {!matches.length && <p>没有匹配的玩法</p>}
          <AnimatedContent key={page} className="rack" stagger={0.024}>
            {matches.slice(page * pageSize, (page + 1) * pageSize).map(([id, m]) => (
              <button
                key={id}
                disabled={busy}
                aria-pressed={id === spec.mode}
                onClick={() => apply(preset(id))}
              >
                <Icon id={id} />
                {m.name}
              </button>
            ))}
          </AnimatedContent>
          <div className="quick-guide">
            <b>操作</b>
            <p>{modes[spec.mode].keys}。按 Esc 暂停或继续。</p>
          </div>
        </section>
        <section className="play" ref={preview}>
          <div className="bar">
            <span>
              <i />
              试玩
            </span>
            <div>
              <button disabled={!past.length || busy} onClick={() => step(true)}>
                ↶ 撤销
              </button>
              <button disabled={!future.length || busy} onClick={() => step(false)}>
                ↷ 重做
              </button>
            </div>
          </div>
          <div className="cabinet">
            <iframe title="试玩窗口" sandbox="allow-scripts" srcDoc={game} />
          </div>
          <p className="note">导出后双击 HTML 即可离线玩</p>
        </section>
        <section className="design">
          <h2>改编游戏</h2>
          <form onSubmit={design}>
            {available && (
              <label className="model">
                <input
                  type="checkbox"
                  checked={model}
                  disabled={busy}
                  onChange={(e) => setModel(e.target.checked)}
                />
                把本次指令和配置交给指定模型
              </label>
            )}
            <label htmlFor="idea">{model ? '模型助手' : '规则助手'}</label>
            <textarea
              id="idea"
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
              maxLength={2000}
              placeholder="试试“改成森林跑酷，5条命，标题《小绿快跑》”"
            />
            <div className="samples">
              {samples.map((s, i) => (
                <button type="button" disabled={busy} key={s} onClick={() => setText(s)}>
                  {['日落跑酷', '森林迷宫', '星云配对'][i]}
                </button>
              ))}
            </div>
            <button className="primary" disabled={!text.trim() || busy} type="submit">
              {busy ? '生成中…' : '应用改编'}
            </button>
          </form>
          {error ? <p role="alert">{error}</p> : <p role="status">{message}</p>}
          <fieldset disabled={busy}>
            <label className="title">
              游戏名
              <Title title={spec.title} change={update} />
            </label>
            {spec.mode === 'channel' ? (
              <FlightQuickEdit spec={spec} update={update} open={() => show('flight')} />
            ) : (
              <div className="palette">
                {Object.entries(themes).map(([id, t]) => (
                  <button key={id} aria-pressed={spec.theme === id} onClick={() => update({ theme: id })}>
                    <i
                      style={{
                        background:
                          'linear-gradient(120deg,' +
                          t.sky +
                          ' 0 33%,' +
                          t.sky2 +
                          ' 33% 66%,' +
                          t.accent +
                          ' 66%)',
                      }}
                    />
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            {arcade(spec.mode) && (
              <>
                <Range label="通关目标" field="goal" unit=" 分" spec={spec} change={update} />
                <Range label="机会" field="lives" unit=" 次" spec={spec} change={update} />
                <Range label="速度" field="speed" unit="%" spec={spec} change={update} />
              </>
            )}
            <Range label="时限" field="seconds" unit=" 秒" spec={spec} change={update} />
            <div className="seed">
              <span>种子 {spec.seed}</span>
              <button onClick={() => update({ seed: (spec.seed % 99999) + 1 })}>换一局</button>
            </div>
          </fieldset>
          <button className="back" onClick={() => preview.current.scrollIntoView()}>
            返回试玩 ↑
          </button>
        </section>
      </main>
      {panel && (
        <ProjectPanel
          initial={panel === 'library' ? 5 : panel === 'flight' ? 1 : 0}
          spec={spec}
          apply={apply}
          engine={engine}
          save={save}
          close={() => show(false)}
        />
      )}
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
