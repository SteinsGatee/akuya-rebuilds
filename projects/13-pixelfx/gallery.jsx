import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { catalog, getEffect, paint, palettes, SIZE, spriteSheet } from './index.js'
import { AnimatedContent, usePageScroll } from './Motion.jsx'
import { Composer } from './Composer.jsx'
import { atlas } from './media.js'
import './gallery.css'

const library = catalog()
const groups = ['全部', ...new Set(library.map((f) => f.category))]
const perPage = 30
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const picks = [
  'hearth',
  'planet',
  'moth',
  'thunder',
  'fountain',
  'ruby',
  'jelly',
  'gate',
  'pinwheel',
  'splash',
  'cat',
  'check',
  'puff',
  'starry',
  'ufo',
  'archer',
  'gift',
  'bat',
  'whale',
  'torch',
  'boom',
  'coin',
  'bot',
  'bloom',
  'jet',
  'laser',
  'arc-blade',
  'cactus',
  'shield',
  'crescent',
]
const curated = [...picks.map(getEffect), ...library.filter((e) => !picks.includes(e.id))]

function save(file, blob) {
  const link = document.createElement('a')
  link.download = file
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 3000)
}

function download(id, options, format) {
  const sheet = spriteSheet(id, options)
  const { pixels, width, height } = sheet
  if (format === 'json') {
    save(id + '.json', new Blob([JSON.stringify(atlas(sheet, id), null, 2)], { type: 'application/json' }))
    return
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
  canvas.toBlob((blob) => save(id + '.png', blob))
}

function Library({ effects, current, onSelect, animated }) {
  const root = useRef(null)
  useEffect(() => {
    const items = [...root.current.querySelectorAll('canvas')].map((canvas) => ({
      canvas,
      id: canvas.dataset.id,
      ctx: canvas.getContext('2d'),
    }))
    const visible = new Set()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      }
    })
    items.forEach(({ canvas, ctx, id }) => {
      paint(ctx, id, 8)
      observer.observe(canvas)
    })
    let tick = 8
    const handle =
      animated &&
      setInterval(() => {
        tick += 2
        if (!document.hidden)
          for (const { canvas, id, ctx } of items) if (visible.has(canvas)) paint(ctx, id, tick)
      }, 1000 / 9)
    return () => {
      clearInterval(handle)
      observer.disconnect()
    }
  }, [effects, animated])
  return (
    <div ref={root}>
      <AnimatedContent className="grid" key={effects[0]?.id || 'none'} stagger={0.008}>
        {effects.map((fx) => (
          <button
            key={fx.id}
            aria-pressed={current === fx.id}
            title={fx.id}
            className="tile"
            onClick={() => onSelect(fx)}
          >
            <canvas width={SIZE} height={SIZE} data-id={fx.id} aria-hidden="true" />
            <span>{fx.name}</span>
          </button>
        ))}
      </AnimatedContent>
    </div>
  )
}

function Inspector({ fx, playing, toggle }) {
  const [editing, edit] = useState(false)
  const [palette, setPalette] = useState(fx.palette)
  const [flip, setFlip] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [tick, setTick] = useState(8)
  const [colors, setColors] = useState(palettes[fx.palette])
  const canvas = useRef(null)
  useEffect(() => {
    if (!playing) return
    const h = setInterval(() => setTick((f) => (f + 1) % fx.frames), 1000 / fx.fps / speed)
    return () => clearInterval(h)
  }, [playing, speed, fx])
  useEffect(
    () => paint(canvas.current.getContext('2d'), fx.id, tick, { flip, palette: colors }),
    [fx, tick, flip, colors],
  )
  function scrub(n) {
    toggle(false)
    setTick((n + fx.frames) % fx.frames)
  }
  function modify(index, c) {
    const list = colors.slice()
    list[index] = c
    setPalette('自定义')
    setColors(list)
  }
  return (
    <AnimatedContent className="inspector">
      <div className="preview-heading">
        <h2>{fx.name}</h2>
        <code>{fx.id}</code>
        <button onClick={() => setFlip(!flip)} aria-pressed={flip}>
          ↔ 镜像
        </button>
      </div>
      <div className="stage">
        <span>48 × 48</span>
        <code>
          {String(tick + 1).padStart(2, '0')} / {fx.frames}
        </code>
        <canvas ref={canvas} width={SIZE} height={SIZE} aria-label={fx.name + '预览'} />
      </div>
      <div className="timeline">
        <button aria-label="上一帧" onClick={() => scrub(tick - 1)}>
          ‹
        </button>
        <button className="play" onClick={() => toggle(!playing)}>
          {playing ? '暂停' : '播放'}
        </button>
        <button aria-label="下一帧" onClick={() => scrub(tick + 1)}>
          ›
        </button>
        <input
          type="range"
          min={0}
          max={fx.frames - 1}
          value={tick}
          aria-label="当前帧"
          onChange={(e) => scrub(Number(e.target.value))}
        />
        <select aria-label="播放速度" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {[0.5, 1, 1.5, 2].map((n) => (
            <option value={n} key={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
      <div className="swatches">
        <select
          aria-label="调色板"
          value={palette}
          onChange={(e) => {
            setPalette(e.target.value)
            setColors(palettes[e.target.value])
          }}
        >
          {Object.keys(palettes).map((key) => (
            <option key={key}>{key}</option>
          ))}
          {palette === '自定义' && <option disabled>自定义</option>}
        </select>
        {colors.map((c, i) => (
          <input
            type="color"
            aria-label={'修改第 ' + (i + 1) + ' 种颜色'}
            key={i}
            value={'#' + c.replace('#', '')}
            onChange={(e) => modify(i, e.target.value)}
          />
        ))}
      </div>
      <div className="downloads">
        <button className="primary" onClick={() => download(fx.id, { flip, palette: colors }, 'png')}>
          ↓ 下载序列图 PNG
        </button>
        <button onClick={() => download(fx.id, { flip, palette: colors }, 'json')}>帧表 JSON</button>
      </div>
      <button className="open-compose" onClick={() => edit(true)}>
        编排动作与图层 ↗
      </button>
      {editing && (
        <Composer fx={fx} options={{ flip, palette: colors }} close={() => edit(false)} save={save} />
      )}
      <small>透明底 · 每行 6 帧 · {fx.fps} fps　倍速只影响预览</small>
      <a href="#library" className="return">
        返回图库 ↑
      </a>
    </AnimatedContent>
  )
}

function App() {
  usePageScroll()
  const [current, setCurrent] = useState(
    () => library.find((e) => e.id === location.hash.slice(1)) || library[0],
  )
  const [category, setCategory] = useState('全部')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [playing, toggle] = useState(!reduced.matches)
  const inspector = useRef(null)
  useEffect(() => {
    const change = () => toggle(!reduced.matches)
    reduced.addEventListener('change', change)
    return () => reduced.removeEventListener('change', change)
  }, [])
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (category === '全部' ? curated : library.filter((f) => f.category === category)).filter((f) =>
      (f.name + ' ' + f.id + ' ' + f.category).includes(term),
    )
  }, [category, search])
  const active = useMemo(() => matches.slice(page * perPage, (page + 1) * perPage), [matches, page])
  const pages = Math.ceil(matches.length / perPage)
  function select(fx) {
    setCurrent(fx)
    history.replaceState(null, '', '#' + fx.id)
    if (matchMedia('(max-width:800px)').matches) inspector.current.scrollIntoView({ block: 'start' })
  }
  function go(n) {
    setPage(n)
    document.querySelector('#library').scrollIntoView({ block: 'start' })
  }
  return (
    <>
      <header>
        <div className="wordmark">
          <i />
          焰点 <b>EMBER FX</b>
        </div>
        <button aria-pressed={playing} onClick={() => toggle(!playing)}>
          {playing ? 'Ⅱ  暂停全部' : '▷  播放全部'}
        </button>
      </header>
      <main>
        <section id="library">
          <div className="title">
            <h1>像素特效图鉴</h1>
            <label className="search">
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <circle cx="8" cy="8" r="5.5" />
                <path d="M12 12L17 17" />
              </svg>
              <input
                type="search"
                placeholder="搜名称或编号"
                aria-label="搜索特效"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(0)
                }}
              />
            </label>
          </div>
          <nav aria-label="按主题筛选">
            {groups.map((c) => (
              <button
                key={c}
                aria-pressed={category === c}
                onClick={() => {
                  setCategory(c)
                  setPage(0)
                }}
              >
                {c}
              </button>
            ))}
          </nav>
          <div className="results">
            <span role="status">
              共 <b>{matches.length}</b> 项
            </span>
            {pages > 1 && (
              <div>
                <button disabled={page === 0} onClick={() => go(page - 1)} aria-label="上一页">
                  ←
                </button>
                <code>
                  {page + 1} / {pages}
                </code>
                <button disabled={page + 1 >= pages} onClick={() => go(page + 1)} aria-label="下一页">
                  →
                </button>
              </div>
            )}
          </div>
          {matches.length === 0 ? (
            <div className="empty">
              当前主题没有匹配的特效。
              <button
                onClick={() => {
                  setSearch('')
                  setCategory('全部')
                }}
              >
                显示全部
              </button>
            </div>
          ) : (
            <Library effects={active} current={current.id} onSelect={select} animated={playing} />
          )}
          {page + 1 < pages && (
            <button className="more" onClick={() => go(page + 1)}>
              下一页 →
            </button>
          )}
        </section>
        <aside ref={inspector}>
          <Inspector key={current.id} fx={current} playing={playing} toggle={toggle} />
        </aside>
      </main>
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
