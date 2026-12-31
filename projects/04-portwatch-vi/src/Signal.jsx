import React,{useState} from 'react'
import {ArrowUpRight,CheckCircle2,Eye,History,ShieldAlert,Star,TriangleAlert} from 'lucide-react'
import {assessment,basics,changes,progress,ranking,repoNames,repository,stages} from './feed.mjs'
import {availability} from '../scout.mjs'

const score = n => n==null?'—':n.toFixed(1)
const signed = n => n==null?'首日':(n>0?'+':'')+score(n)
const asOf = () => Date.now()/86400000

export function Trend({days,compact=false,index=days.length-1}) {
  if(days.length<2) return <small>需要两个可比日期才能显示趋势</small>
  const w=compact?166:760,h=compact?46:184
  const scores = days.flatMap(d=>[d.score,d.average]).filter(n=>n!=null)
  const low=Math.max(0,Math.floor(Math.min(...scores)/5)*5-5)
  const high=Math.min(100,Math.ceil(Math.max(...scores)/5)*5+5)
  const left=compact?10:38
  const x=i=>left+(w-left-10)*i/(days.length-1)
  const y=value=>10+(h-20)*(1-(value-low)/(high-low))
  const path=key=>days.map((d,i)=>[x(i),y(d[key])].join(',')).join(' ')
  return <svg className={compact?'mini-trend':'trend'} viewBox={'0 0 '+w+' '+h}
    role="img" aria-label={'本地评分走势，'+days[0].date+' 至 '+days.at(-1).date}>
    {!compact&&[low,(low+high)/2,high].map(n=><g key={n}>
      <text x="0" y={y(n)+4} fontSize="15" fill="#516365">{n}</text>
      <line x1={left} x2={w-10} y1={y(n)} y2={y(n)} stroke="#aabaae" strokeDasharray="4 5"/>
    </g>)}
    <polyline points={path('average')} fill="none" stroke="#427a74" strokeWidth={compact?1.8:2.7} strokeLinejoin="round"/>
    <polyline points={path('score')} fill="none" stroke="#ed582d" strokeWidth={compact?2.2:3.5} strokeLinejoin="round"/>
    {!compact&&<line x1={x(index)} x2={x(index)} y1="5" y2={h-6} stroke="currentColor" strokeDasharray="4 4"/>}
    <circle cx={x(index)} cy={y(days[index].score)} r={compact?3:5} stroke="#faf8f1" fill="#ed582d"/>
  </svg>
}

export function Headline({feed,timeline}) {
  const top=ranking(feed.rows.filter(r=>r.tier==='tracked')).slice(0,3)
  if(!top.length)return null
  const age=Math.max(0,Math.floor(asOf()-Date.parse(feed.updated)/86400000))
  return <section className="headline" aria-label="主榜最高分与趋势">
    <div className="front-runner">
      <span className="upper">社区进度评分</span>
      <strong>{score(progress(top[0]))}<small> / 100</small></strong>
    </div>
    <div className="leader-line">
      <div className="leaders">{top.map((row,i)=><span key={row.id}>{i+1}　<b>{row.name}</b>　{score(progress(row))}</span>)}</div>
      <div className="ruler" role="meter" aria-label="最高分" aria-valuenow={progress(top[0])} aria-valuemin="0" aria-valuemax="100">
        <i style={{width:progress(top[0])+'%'}}/>
        {[25,40,50,60,70,80,90].map(n=><b key={n} style={{left:n+'%'}}/>)}
      </div>
      <small>按公开记录计算，不代表完成百分比。{age>=7?'来源已 '+age+' 天未更新。':'以来源日期为准。'}</small>
    </div>
    <button className="trend-link" onClick={timeline} aria-label="查看每日变化">
      <Trend days={feed.history} compact />
      <span><History size={14}/> {feed.history.length} 期记录 <ArrowUpRight size={15}/></span>
    </button>
  </section>
}

export function Breakdown({row,history,repo,replace}) {
  const [waiting,setWaiting]=useState(false)
  async function verify() {
    setWaiting(true)
    try {
      const result=await availability(url=>fetch(url,{
        signal:AbortSignal.timeout(12000),redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'
      }),row,repo)
      replace(result)
    } finally {setWaiting(false)}
  }
  const grade = assessment(row)
  const checked = repository(row)
  const probe = row.probe?.checked?row.probe:null
  const stats = probe?.state==='open'||probe?.state==='archived'?probe:row.stats
  const points=history.filter(day=>day.values[row.id]!=null)
  const first=points[0],last=points.at(-1)
  return <div className="score-detail">
    <div><h3>分数怎么算</h3>
      <div className="math">{score(Math.max(grade.base,grade.milestones))} 阶段 + {score(grade.frames)} 帧率 + {score(grade.stable)} 稳定性 <strong>= {score(grade.score)}</strong></div>
      <span>连续通过 {grade.contiguous} / 6 项。接下来关注「{grade.next}」。</span>
      {first&&last&&first!==last&&<span>从 {first.date} 到 {last.date}，分数变化 {signed(last.values[row.id]-first.values[row.id])}。</span>}
      {row.claims?.length>0&&<strong className="caution">「{row.claims.join('、')}」为未核实说法，未加分。</strong>}
    </div>
    <div><h3>基础工作 · {score(grade.base)} / 25</h3>
      <div className="foundation">{basics.map(([,label,weight],i)=>
        <div key={label}>{label}　{row.foundation?.[i]==null?'未标注':score(row.foundation[i]*weight)+' / '+weight}</div>)}</div>
      <span>基础与阶段取高值，不重复计分。</span>
    </div>
    <div><h3>{repoNames[checked.state]} · {probe?.checked||'汇总记录'}</h3>
      {row.probe?.failedAt&&<span className="caution">{row.probe.failedAt} 核对失败，保留上次资料。</span>}
      <span>星标 {stats?.stars??'—'}　分叉 {stats?.forks??'—'}　议题 {stats?.issues??'—'}</span>
      <span>最近推送 {stats?.pushed??'未记录'}　七日提交 {stats?.weekly??'—'}</span>
      {row.changed&&<span>来源记录的说明变更日 {row.changed}</span>}
      {row.stats?.notice&&<span>社区索引记录了 {row.stats.notice} 的移除通知。</span>}
      {repo&&<button className="repo-check" disabled={waiting} onClick={verify}>{waiting?'正在核对…':'核对仓库状态'}</button>}
    </div>
  </div>
}

export function HistoryPanel({feed}) {
  const days=changes(feed.history)
  const [selected,select]=useState(days.at(-1)?.date)
  const [onlyMoves,filterMoves]=useState(false)
  const index = Math.max(0,days.findIndex(d=>d.date===selected))
  const day = days[index]
  if(!day) return <p>目前没有可比日期。</p>
  const updated=days.filter(d=>d.movers.length||d.added||d.removed)
  const visible=onlyMoves?updated:days
  function toggleMoves() {
    if(!onlyMoves && updated.length && !updated.includes(day)) select(updated.at(-1).date)
    filterMoves(!onlyMoves)
  }
  return <section className="archive">
    <div className="panel-heading">
      <div><h2>同一把尺，逐日回看</h2><p>每期取当天末次可用快照。没有记录的日期不补值。</p></div>
      {location.protocol!=='file:'&&<div className="archive-links"><a href="./news/index.html">静态存档</a><a href="./news/feed.xml">RSS</a></div>}
    </div>
    <div className="chart-frame">
      <div>
        <div className="legend"><b>最高分</b><span>前三均分</span></div>
        <Trend days={days} index={index}/>
        <input aria-label="趋势日期" type="range" min="0" max={days.length-1} step="1" value={index}
          aria-valuetext={day.date} onChange={event=>select(days[+event.target.value].date)}/>
        <div className="axis"><span>{days[0].date}</span><span>{days.at(-1).date}</span></div>
      </div>
      <article aria-live="polite">
        <time>{day.date}</time>
        <strong>{score(day.score)} <em>{signed(day.delta)}</em></strong>
        <b>{day.leader||'暂无排名'}</b>
        <p>前三平均 {score(day.average)} 分。主榜 {day.active} 个项目，{day.playable} 个报告达到操作阶段。</p>
      </article>
    </div>
    {day.movers.length>0&&<div className="movers">{day.movers.map(m=><span key={m.id}>
      {feed.rows.find(row=>row.id===m.id)?.name??m.id} <b>{signed(m.delta)}</b>
    </span>)}</div>}
    <div className="panel-heading"><h3>逐期变化</h3><button className="watch-toggle" aria-pressed={onlyMoves} onClick={toggleMoves}>只看有变动的日期</button></div>
    <div className="daily">{visible.map(d=><button key={d.date} aria-pressed={day.date===d.date} onClick={()=>select(d.date)}>
      <time>{d.date}</time><b>{d.leader||'—'}</b><strong>{score(d.score)}</strong>
      <span>{d.delta===null?'首期':d.movers.length||d.added||d.removed?'分数变化 '+d.movers.length+' 项　·　新增 '+d.added+'，移出 '+d.removed:'主榜分数与名单未变'}</span>
    </button>).reverse()}</div>
    {!visible.length&&<p>可比记录中没有主榜变动。</p>}
    {feed.gaps?.length>0&&<p className="aside">缺少可比阶段或读取失败的源日期　{feed.gaps.join('、')}</p>}
  </section>
}

export function queue(feed) {
  const all=[...(feed.queue?.records??[]),...(feed.scout?.records??[])]
  return [...new Map(all.map(x=>[x.name.toLowerCase(),x])).values()]
}

const storageKey='pitboard-watch-v1'
function loadWatch() {
  try {
    const list=JSON.parse(localStorage.getItem(storageKey)??'[]')
    return Array.isArray(list)?list:[]
  } catch {return []}
}

export function CandidatePanel({feed,query}) {
  const [watch,setWatch]=useState(loadWatch)
  const [only,setOnly]=useState(false)
  const [temporary,setTemporary]=useState(false)
  function toggle(name) {
    const next=watch.includes(name)?watch.filter(x=>x!==name):[...watch,name]
    setWatch(next)
    try {localStorage.setItem(storageKey,JSON.stringify(next))} catch {setTemporary(true)}
  }
  const rows=queue(feed).filter(x=>(!only||watch.includes(x.name))&&[x.name,x.language,x.platform].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="archive">
    <div className="panel-heading">
      <div><h2>等待复核的项目</h2><p>只列公开元数据。候选没有进度分，关注记录保存在当前浏览器。</p></div>
      <button className="watch-toggle" aria-pressed={only} onClick={()=>setOnly(!only)}><Star size={16}/> 只看我的关注</button>
    </div>
    {temporary&&<p>浏览器未允许保存，关注仅在本次页面有效。</p>}
    {feed.scout&&<p className="aside">{feed.scout.date} 检索　{feed.scout.sources.map(r=>r.name+' '+(r.status==='ok'?r.total+' 条':r.status)).join('　·　')}。排除重复 {feed.scout.duplicate} 条、风险词 {feed.scout.unsafe} 条、证据不足 {feed.scout.thin} 条。</p>}
    <div className="candidates">{rows.map(row=><div key={row.name}>
      <b>{row.name}</b><span>{row.platform}　·　{row.language||'未注明语言'}</span>
      <span>{row.stars??'—'} ★　{row.updated||'日期未知'}</span>
      <button aria-label={'关注 '+row.name} aria-pressed={watch.includes(row.name)} onClick={()=>toggle(row.name)}>
        <Star size={16} fill={watch.includes(row.name)?'currentColor':'none'}/> {watch.includes(row.name)?'已关注':'关注'}
      </button>
    </div>)}</div>
    {!rows.length&&<p className="zero">暂时没有匹配的候选。</p>}
  </section>
}

export function Evidence({feed}) {
  const checked=feed.rows.filter(x=>x.probe?.checked&&!x.probe.failedAt)
  const claims=feed.rows.filter(x=>x.claims?.length)
  const failed=feed.rows.filter(x=>x.probe?.failedAt).length
  const date=checked.map(x=>x.probe.checked).sort().at(-1)
  return <section className="archive">
    <div className="panel-heading"><div><h2>能核对什么</h2><p>仓库能打开，不代表项目可用。社区测试和未核实的说法单列。</p></div></div>
    <div className="evidence">
      <article><CheckCircle2 size={21}/><h3>公开接口已核对</h3>
        <strong>{checked.length} / {feed.rows.length}</strong>
        <p>{date?'最近查询 '+date:'尚无独立查询'}。其余 {failed} 个查询失败，{feed.rows.length-checked.length-failed} 个缺少可用标识。</p>
        {['open','archived','missing','restricted'].map(state=><div key={state}>{repoNames[state]} <b>{checked.filter(r=>r.probe.state===state).length}</b></div>)}
      </article>
      <article><Eye size={21}/><h3>社区记录</h3><strong>{feed.updated.slice(0,10)}</strong>
        <p>测试环境和判断来自社区。阶段、帧率和稳定性没有经过本站实机验证。</p>
        <p>404 只说明当前查不到仓库。451 是受限访问状态。这里不推断关闭原因。</p>
      </article>
      <article><TriangleAlert size={21}/><h3>未核实说法</h3><strong>{claims.length} 项</strong>
        <p>不引用原帖链接，这些说法不增加榜单分数。</p>
        {claims.map(x=><div key={x.id}><b>{x.name}</b> {x.claims.join('、')}</div>)}
      </article>
    </div>
    <div className="safety-note">
      <ShieldAlert size={35}/><div><h3>这里没有游戏下载</h3>
        <p>社区索引标记了 {feed.riskCounts?.lures??'—'} 条下载诱导、{feed.riskCounts?.copies??'—'} 条疑似复制记录和 {feed.riskCounts?.networks??'—'} 条批量克隆记录。分类可能重叠。</p>
        <p>遇到索要账户密码、要求运行来路不明的安装程序或关闭防护的页面，请退出。到 <a href="https://www.rockstargames.com/VI" target="_blank" rel="noreferrer">发行方页面</a> 核对支持平台，参阅 <a href="https://consumer.ftc.gov/articles/how-recognize-avoid-phishing-scams" target="_blank" rel="noreferrer">防钓鱼指引</a>。</p>
      </div>
    </div>
  </section>
}
