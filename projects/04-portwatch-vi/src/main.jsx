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
import { assessment, endpoint, merge, progress, ranking, readFeed, repository, source, stage, stages } from './feed.mjs'
import { Breakdown, CandidatePanel, Evidence, Headline, HistoryPanel, queue } from './Signal'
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
  const repos = useRef(new Map())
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
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      })
      if (!res.ok) throw new Error('请求失败')
      const raw=await res.json()
      const latest = readFeed(raw)
      if (latest.updated < lastUpdate.current) throw new Error('时间倒退')
      repos.current = new Map(raw.efforts.filter(item=>/^[\w.-]+\/[\w.-]+$/.test(item.repo??'')).map(item=>[item.id,item.repo]))
      lastUpdate.current = latest.updated
      setFeed(last=>merge(last,latest))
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
    return () => active.current?.abort()
  }, [])
  const replace = next => setFeed(current=>({
    ...current,rows:current.rows.map(row=>row.id===next.id?{...row,probe:next.probe}:row)
  }))
  return { feed, status, sync, repos:repos.current, replace }
}

function Result({ row, position, open, toggle, history,repo,replace }) {
  const label = stage(row)
  const state = repository(row).state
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
          <span>{row.gpu.join(' · ') || '显卡未标注'}
            {state==='restricted'?' · 451':state==='missing'?' · 404':state==='archived'?' · 已归档':''}
            {row.claims?.length?' · 待核实':''}</span>
        </span>
        <span className="lane" aria-label={'已到达' + label}>
          {row.marks.map((v, i) => (
            <span key={i} className={'segment ' + (v === null ? 'unknown' : '')}>
              <span className="ink" style={{ width: 100 * (v || 0) + '%' }} />
            </span>
          ))}
        </span>
        <span className="current"><b>{progress(row).toFixed(1)}</b><small>{label}</small></span>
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
          <Breakdown row={row} history={history} repo={repo} replace={replace}/>
          <p>
            评估日期 {row.date || '未记录'}。
            {row.fps ? '帧率由社区记录，测试硬件和场景可能不同。' : '没有可对比的帧率记录。'}
          </p>
        </div>
      )}
    </li>
  )
}

const empty = { query: '', gpu: 'all', sort: 'stage', state:'all' }
function App() {
  const quiet = useMotion()
  const { feed, status, sync, repos, replace } = useTracker()
  const [group, setGroup] = useState('tracked')
  const [filters, setFilters] = useState(empty)
  const [active, setActive] = useState('')
  const tracks = feed.rows.filter((row) => row.tier === 'tracked')
  const waiting = feed.rows.filter((row) => row.tier === 'watchlist')
  const shown = ranking(group === 'tracked' ? tracks : waiting, filters)
  const playable = tracks.filter(row=>assessment(row).contiguous>=5).length
  const isBoard = group==='tracked' || group==='watchlist'
  const switchTo = next => { setGroup(next); setActive(''); setFilters(empty) }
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
      <Headline feed={feed} timeline={()=>switchTo('history')}/>
      <section className="tools" aria-label="筛选项目">
        <div className="groups">
          {[
            ['tracked', '进度榜', tracks],
            ['watchlist', '观察名单', waiting],
            ['candidates', '候选池', queue(feed)],
            ['history', '时间线'],
            ['sources', '核实与防骗'],
          ].map(([id, label, list]) => (
            <button
              key={id}
              aria-pressed={group === id}
              onClick={() => switchTo(id)}
            >
              {label} {list && <span>{list.length}</span>}
            </button>
          ))}
        </div>
        {(isBoard||group==='candidates')&&<div className="filterbar">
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
          {isBoard&&<><label className="choose">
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
              <option value="activity">近期提交</option>
            </select>
            <ChevronDown size={14} />
          </label>
          <label className="choose">
            <select aria-label="仓库状态" value={filters.state} onChange={filter('state')}>
              <option value="all">全部状态</option>
              <option value="open">公开可查</option>
              <option value="missing">未找到</option>
              <option value="restricted">访问受限</option>
              <option value="archived">已归档</option>
              <option value="unknown">尚未核对</option>
            </select>
            <ChevronDown size={14}/>
          </label></>}
        </div>}
      </section>
      {group==='history'&&<HistoryPanel feed={feed}/>}
      {group==='sources'&&<Evidence feed={feed}/>}
      {group==='candidates'&&<CandidatePanel feed={feed} query={filters.query}/>}
      {isBoard&&<>
      <div className="columns" aria-hidden="true">
        <span>#</span>
        <span>项目 / 显卡</span>
        <div className="labels">
          {stages.map(([, title]) => (
            <span key={title}>{title}</span>
          ))}
        </div>
        <span>分数<span className="stage-header"> / 阶段</span></span>
        <span>帧率</span>
      </div>
      <ol className="grid">
        {shown.map((row, i) => (
          <Result
            key={row.id}
            row={row}
            position={i + 1}
            history={feed.history}
            repo={repos.get(row.id)}
            replace={replace}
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
      </>}
      <footer id="method">
        <h2>怎样读这份记录</h2>
        <div>
          <p>
            六项连续阶段的权重依次为 25、15、10、10、10、10 分。部分达到按比例计，遇到未完成的一项就停止累加。缺失的阶段用斜纹标记，未核实说法单列。
          </p>
          <p>
            加载框架、着色处理、图形支持和验证记录分别占 8、5、8、4 分。基础与阶段得分取高值。连续通过操作阶段后，帧率按 30 FPS 给满 10 分，达到 30 FPS 后稳定性还可获得 10 分。同分先看帧率。
          </p>
          <p>榜单反映历史社区测试，仓库状态来自单独的公开接口检查。打开网页版时核对一次来源，离线包仅在点刷新时发起请求。时间按 UTC 记录。</p>
          {location.protocol!=='file:'&&<a href="./readable/index.html">无脚本版记录 <ArrowUpRight size={17}/></a>}
          <a href={source} target="_blank" rel="noreferrer">
            查看 PortWatch VI 记录方法 <ArrowUpRight size={17} />
          </a>
        </div>
      </footer>
    </main>
  )
}
createRoot(document.getElementById('root')).render(<App />)
