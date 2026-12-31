import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUpRight, ChevronDown, RefreshCw, Search, SlidersHorizontal, X, Check } from 'lucide-react'
import { gsap } from 'gsap'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource-variable/space-grotesk/index.css'
import CountUp from './vendor/CountUp'
import Coast from './Coast'
import { endpoint, ranking, readFeed, source, stage, stages } from './feed.mjs'
import snapshot from './snapshot.json'
import './styles.css'

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
function useMotion() {
  const [quiet, setQuiet] = useState(reduced.matches)
  useEffect(() => {
    const change = () => setQuiet(reduced.matches)
    reduced.addEventListener('change', change)
    return () => reduced.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    if (quiet) return
    const lenis = new Lenis({ autoRaf: true, anchors: true, lerp: 0.16 })
    const ctx = gsap.context(() => {
      gsap.from('.sun', { y: 42, duration: 1.15, ease: 'expo.out' })
      gsap.from('.lane .ink', {
        scaleX: 0,
        transformOrigin: 'left',
        duration: 0.65,
        ease: 'expo.out',
        stagger: 0.006,
      })
    })
    return () => {
      lenis.destroy()
      ctx.revert()
    }
  }, [quiet])
  return quiet
}

function useTracker() {
  const [feed, setFeed] = useState(snapshot)
  const [status, setStatus] = useState('快照')
  const active = useRef(null)
  const lastUpdate = useRef(snapshot.updated)
  async function sync() {
    if (active.current) return
    const task = new AbortController()
    active.current = task
    setStatus('检查更新中')
    const timeout = setTimeout(() => task.abort(), 12000)
    try {
      const res = await fetch(endpoint, {
        cache: 'no-cache',
        signal: task.signal,
        referrerPolicy: 'no-referrer',
      })
      if (!res.ok) throw new Error('请求失败')
      const latest = readFeed(await res.json())
      if (latest.updated < lastUpdate.current) throw new Error('时间倒退')
      lastUpdate.current = latest.updated
      setFeed(latest)
      setStatus('已核对数据源')
    } catch {
      setStatus('刷新失败，保留上次记录')
    } finally {
      clearTimeout(timeout)
      active.current = null
    }
  }
  useEffect(() => {
    if (location.protocol === 'file:') return
    sync()
    const timer = setInterval(
      () => {
        if (!document.hidden) sync()
      },
      15 * 60 * 1000,
    )
    return () => {
      clearInterval(timer)
      active.current?.abort()
    }
  }, [])
  return { feed, status, sync }
}

function Result({ row, position, open, toggle }) {
  const label = stage(row)
  return (
    <li className={open ? 'open' : ''}>
      <button
        className="line"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? 'details-' + row.id : undefined}
      >
        <span className="rank">{String(position).padStart(2, '0')}</span>
        <span className="identity">
          <strong>{row.name}</strong>
          <span>{row.gpu.join(' · ') || '显卡未标注'}</span>
        </span>
        <span className="lane" aria-label={'已到达' + label}>
          {row.marks.map((v, i) => (
            <span key={i} className={'segment ' + (v === null ? 'unknown' : '')}>
              <span className="ink" style={{ width: 100 * (v || 0) + '%' }} />
            </span>
          ))}
        </span>
        <span className="current">{label}</span>
        <span className="fps">
          {row.fps ?? '—'} <small>{row.fps ? 'FPS' : '暂无'}</small>
        </span>
        <ChevronDown className="expand" size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="detail" id={'details-' + row.id}>
          <ol>
            {stages.map(([, title], i) => {
              const value = row.marks[i]
              return (
                <li key={title}>
                  <b>{title}</b>
                  <span>
                    {value === null ? (
                      '未标注'
                    ) : value === 1 ? (
                      <>
                        <Check size={15} /> 已达到
                      </>
                    ) : value > 0 ? (
                      '部分达到'
                    ) : (
                      '未达到'
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
          <p>
            评估日期 {row.date || '未记录'} {row.status && ' · ' + row.status}。
            {row.fps ? '帧率由社区记录，测试硬件和场景可能不同。' : '没有可对比的帧率记录。'}
          </p>
        </div>
      )}
    </li>
  )
}

const empty = { query: '', gpu: 'all', sort: 'stage' }
function App() {
  const quiet = useMotion()
  const { feed, status, sync } = useTracker()
  const [group, setGroup] = useState('tracked')
  const [filters, setFilters] = useState(empty)
  const [active, setActive] = useState('')
  const tracks = feed.rows.filter((row) => row.tier === 'tracked')
  const waiting = feed.rows.filter((row) => row.tier === 'watchlist')
  const shown = ranking(group === 'tracked' ? tracks : waiting, filters)
  const playable = tracks.filter((row) => row.marks[4] === 1).length
  const filter = (key) => (e) => setFilters({ ...filters, [key]: e.target.value })
  return (
    <main id="top">
      <header>
        <a className="brand" href="#top" aria-label="Pitboard 首页">
          <i aria-hidden="true" />
          PITBOARD
        </a>
        <div className="meta">
          <div>
            <b>数据日期 {feed.updated.slice(0, 10)}</b>
            <small role="status">{status}</small>
          </div>
          <button aria-label="刷新数据" className="refresh" onClick={sync} disabled={status === '检查更新中'}>
            <RefreshCw size={17} />
          </button>
        </div>
      </header>
      <section className="mast">
        <div>
          <h1>
            GTA VI <span>移植观察</span>
          </h1>
          <p>
            PC 移植研究中，<b>{quiet ? playable : <CountUp to={playable} duration={0.8} />}</b>{' '}
            个项目报告可操控角色。
          </p>
          <a className="note" href="#method">
            怎样读这份记录 <ChevronDown size={16} />
          </a>
        </div>
        <Coast />
      </section>
      <section className="tools" aria-label="筛选项目">
        <div className="groups">
          {[
            ['tracked', '进度榜', tracks],
            ['watchlist', '观察名单', waiting],
          ].map(([id, label, list]) => (
            <button
              key={id}
              aria-pressed={group === id}
              onClick={() => {
                setGroup(id)
                setActive('')
              }}
            >
              {label} <span>{list.length}</span>
            </button>
          ))}
        </div>
        <div className="filterbar">
          <label className="search">
            <Search size={17} />
            <input
              aria-label="查找项目"
              placeholder="查找项目"
              value={filters.query}
              onChange={filter('query')}
            />
            {filters.query && (
              <button onClick={() => setFilters({ ...filters, query: '' })} aria-label="清除搜索">
                <X size={15} />
              </button>
            )}
          </label>
          <label className="choose">
            <SlidersHorizontal size={16} />
            <select aria-label="显卡" value={filters.gpu} onChange={filter('gpu')}>
              <option value="all">全部显卡</option>
              <option>AMD</option>
              <option>NVIDIA</option>
              <option>Intel</option>
            </select>
            <ChevronDown size={14} />
          </label>
          <label className="choose">
            <select aria-label="排序" value={filters.sort} onChange={filter('sort')}>
              <option value="stage">进度优先</option>
              <option value="frames">帧率优先</option>
              <option value="date">最近评估</option>
            </select>
            <ChevronDown size={14} />
          </label>
        </div>
      </section>
      <div className="columns" aria-hidden="true">
        <span>#</span>
        <span>项目 / 显卡</span>
        <div className="labels">
          {stages.map(([, title]) => (
            <span key={title}>{title}</span>
          ))}
        </div>
        <span>当前阶段</span>
        <span>帧率</span>
      </div>
      <ol className="grid">
        {shown.map((row, i) => (
          <Result
            key={row.id}
            row={row}
            position={i + 1}
            open={active === row.id}
            toggle={() => setActive(active === row.id ? '' : row.id)}
          />
        ))}
      </ol>
      {!shown.length && (
        <div className="zero" role="status">
          没有匹配的记录。<button onClick={() => setFilters(empty)}>清除筛选</button>
        </div>
      )}
      <footer id="method">
        <h2>怎样读这份记录</h2>
        <div>
          <p>
            从加载到剧情，共六个阶段。实色表示该项已达到，部分填充表示只完成了一部分。点击项目可以查看逐项记录。排名按六项数值之和排序，同分时按帧率排序。
          </p>
          <p>
            这里只呈现社区报告，帧率不能代表在你的电脑上的表现。观察名单单独列出。数据时间按 UTC
            计算，页面打开时及可见期间每 15 分钟检查一次来源。
          </p>
          <a href={source} target="_blank" rel="noreferrer">
            查看 PortWatch VI 原始记录 <ArrowUpRight size={17} />
          </a>
        </div>
      </footer>
    </main>
  )
}
createRoot(document.getElementById('root')).render(<App />)
