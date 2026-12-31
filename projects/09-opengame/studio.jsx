import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { arcade, brief, limits, modes, preset, remix, themes, validate } from './design.js'
import { playable } from './portable.js'
import engine from './engine.js?raw'
import { AnimatedContent, usePageScroll } from './Motion.jsx'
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

function Icon({ name }) {
  const art = {
    boat: (
      <>
        <path d="M4 36H52L43 46H13Z" fill="#fc8562" />
        <path d="M26 10V32H9Z" fill="#fff7dc" />
        <path d="M30 14V32H47Z" fill="#6de1ef" />
        <path d="M30 8L44 11 30 15Z" fill="#ffcf6b" />
      </>
    ),
    runner: (
      <>
        <rect x="16" y="8" width="30" height="23" rx="8" fill="#fff3de" />
        <rect x="22" y="13" width="25" height="12" rx="5" fill="#23243d" />
        <path d="M29 17V21M38 17V21" stroke="#70fade" strokeWidth="3" />
        <path d="M24 34L16 44M32 34L40 44" stroke="#ffd380" strokeWidth="7" />
        <path d="M8 30L23 34" stroke="#ff8d87" strokeWidth="5" />
      </>
    ),
    orbit: (
      <>
        <circle cx="28" cy="28" r="15" fill="#bd9af7" />
        <ellipse
          cx="28"
          cy="28"
          rx="25"
          ry="7"
          transform="rotate(-25 28 28)"
          stroke="#ffdc82"
          strokeWidth="3"
          fill="none"
        />
        <circle cx="40" cy="9" r="3" fill="#fff" />
      </>
    ),
    tap: (
      <>
        <path d="M28 5 35 19 51 22 39 33 42 48 28 41 14 48 17 33 5 22 21 19Z" fill="#ffcf67" />
        <circle cx="24" cy="22" r="3" fill="#fff" />
      </>
    ),
    flower: (
      <>
        {Array.from({ length: 6 }, (_, i) => (
          <circle key={i} transform={'rotate(' + i * 60 + ' 28 28)'} cx="28" cy="15" r="8" fill="#9df4d4" />
        ))}
        <circle cx="28" cy="28" r="9" fill="#ffcf67" />
      </>
    ),
    cards: (
      <>
        <rect x="8" y="11" width="26" height="35" rx="4" fill="#f57c72" transform="rotate(-14 21 28)" />
        <g transform="rotate(12 34 28)">
          <rect x="21" y="10" width="26" height="35" rx="4" fill="#fff3dd" />
          <path d="M34 17 41 27 34 37 27 27Z" fill="#d96363" />
        </g>
      </>
    ),
    maze: (
      <>
        <path
          d="M11 44V11H45V44H23V23H34"
          stroke="#85b7ff"
          strokeWidth="6"
          strokeLinejoin="round"
          fill="none"
        />
        <circle cx="34" cy="23" r="5" fill="#ffd875" />
      </>
    ),
    pipes: (
      <>
        <path d="M6 18H23V39H41V13" stroke="#cf9af7" strokeWidth="8" fill="none" strokeLinejoin="round" />
        <circle cx="23" cy="39" r="6" fill="#ffdd78" />
        <circle cx="41" cy="12" r="5" fill="#f8e9ff" />
      </>
    ),
  }
  return (
    <svg width="49" height="49" viewBox="0 0 56 56" aria-hidden="true">
      {art[name]}
    </svg>
  )
}

function Title({ title, change }) {
  const [value, setValue] = useState(title)
  useEffect(() => setValue(title), [title])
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
  useEffect(() => setDraft(spec[field]), [spec])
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
            选择玩法 <small>{Object.keys(modes).length} 款</small>
          </h2>
          <AnimatedContent className="rack" stagger={0.024}>
            {Object.entries(modes).map(([id, m]) => (
              <button
                key={id}
                disabled={busy}
                aria-pressed={id === spec.mode}
                onClick={() => apply(preset(id))}
              >
                <Icon name={m.icon} />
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
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
