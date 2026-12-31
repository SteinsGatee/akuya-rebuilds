export const endpoint = 'https://raw.githubusercontent.com/4lwayz/portwatch-vi/main/data/tracker.json'
export const source = 'https://github.com/4lwayz/portwatch-vi#what-the-scout-does-scriptsscoutmjs'
export const stages = [
  ['loads', '加载',25], ['boots', '启动',15], ['menu', '菜单',10],
  ['world', '场景',10], ['playable', '操作',10], ['story', '剧情',10]
]
export const basics = [
  ['loader','加载框架',8],['shaders','着色处理',5],['graphics','图形支持',8],['proven','验证记录',4]
]
const count = n=>Number.isSafeInteger(n) && n>=0 ? n : null
const unit = n=>Number.isFinite(n)?Math.min(1,Math.max(0,n)):null
const day = s=>typeof s==='string' && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString().slice(0,10):null
const risk = /(?:download|installer|crack|torrent|keygen|unlocker|repack|leaked?\s*(?:build|files?)|free\s*(?:gta|game|pc)|\.(?:exe|dll|pkg|iso|zip|rar|7z|bin)\b|免费下载|破解版|安装包)/i
const safe = s=>typeof s==='string' && /^[\p{L}\p{N}_. ()+-]{1,80}$/u.test(s) && !risk.test(s)
const round = n=>Math.round(n*10)/10
export function assessment(row) {
  const base = round(basics.reduce((n,[,,weight],i)=>n+weight*(row.foundation?.[i]??0),0))
  let contiguous = 0, milestones = 0
  for (const [i,[,,weight]] of stages.entries()) {
    const mark=row.marks[i]??0
    milestones+=mark*weight
    if(mark!==1) break
    contiguous++
  }
  const stagePoints = Math.max(base,milestones)
  const frames = contiguous>=5 ? 10*Math.min(1,(row.fps??0)/30) : 0
  const stable = contiguous>=5 && row.fps>=30 ? 10*(row.stability??0) : 0
  return {
    score:round(stagePoints+frames+stable),base,contiguous,milestones:round(milestones),
    frames:round(frames),stable:round(stable),
    next:stages[contiguous]?.[1] ?? (row.fps<30 || !row.fps ? '30 FPS' : row.stability!==1?'稳定性':'复核完整流程')
  }
}

export const progress = row=>assessment(row).score
export const stage = row=>stages[assessment(row).contiguous-1]?.[1] ?? '准备中'
export function ranking(rows,{query='',gpu='all',sort='stage',state='all'}={}) {
  const term=query.trim().toLowerCase()
  return rows.filter(row=>
    row.name.toLowerCase().includes(term) && (gpu==='all'||row.gpu.includes(gpu)) &&
    (state==='all'||repository(row).state===state)
  ).sort((a,b)=>{
    const score=progress(b)-progress(a),frames=(b.fps??0)-(a.fps??0)
    const date=(b.date??'').localeCompare(a.date??''),tie=a.name.localeCompare(b.name)
    if (sort==='frames') return frames||score||tie
    if (sort==='date') return date||score||tie
    if (sort==='activity') return (b.probe?.weekly??b.stats?.weekly??-1)-(a.probe?.weekly??a.stats?.weekly??-1)||score||tie
    return score||frames||tie
  })
}

export function repository(row) {
  if (row.probe && row.probe.state!=='error') return row.probe
  return {state:row.stats?.state ?? 'unknown',checked:null}
}
export const repoNames = {
  open:'公开可查', archived:'已归档',missing:'未找到 · 404',restricted:'访问受限 · 451',
  unknown:'尚未核对',error:'核对失败'
}
function numbers(stats) {
  return {
    state:stats?.missingStatus===451?'restricted':stats?.missing?'missing':stats?.archived?'archived':'unknown',
    stars:count(stats?.stars),forks:count(stats?.forks),issues:count(stats?.openIssues),
    weekly:count(stats?.commits7d),pushed:day(stats?.pushedAt),notice:day(stats?.dmca?.date)
  }
}

export function candidates(items,rows,platform='社区汇总') {
  const seen = new Set(rows.map(r=>r.name.toLowerCase()))
  const records = []
  let duplicate=0,unsafe=0,thin=0
  for (const entry of items) {
    const name=entry.name
    if(!safe(name)||/^(?:\.github|gta[-_ ]?6[-_ ]?pc)$/i.test(name)||risk.test(String(entry.description??''))||entry.private) {unsafe++;continue}
    if(entry.fork||entry.forked_from_project||seen.has(name.toLowerCase())) {duplicate++;continue}
    const text = name + ' ' + String(entry.description ?? '')
    if (platform !== '社区汇总' && (
        !/(gta[\s_-]?(vi|6)\b|grand theft auto (vi|6))/i.test(text) ||
        !/(compatibility|benchmark|track(er|ing)|emulat|research|recompil|progress|performance|兼容|研究|进展)/i.test(text) ||
        /^(?:\.github|gta[-_ ]?6[-_ ]?pc)$|hook|trainers?|cheat|\bmod\b|menu|outfits?|editor|\bleak|game files|binaries|executable|re-?upload/i.test(text)
    )) { thin++;continue }
    const language = safe(entry.language)?entry.language:null
    const stars = count(entry.stargazers_count??entry.star_count??entry.stars)
    const updated=day(entry.pushed_at??entry.last_activity_at??entry.pushedAt??entry.foundAt)
    if ((!language && !updated) || entry.archived || entry.size===0 || entry.empty_repo) {thin++;continue}
    seen.add(name.toLowerCase())
    records.push({name,language,stars,updated,platform})
  }
  return {records,duplicate,unsafe,thin}
}

export function readFeed(data) {
  if(!day(data?.updated)||!Array.isArray(data?.efforts)) throw Error('数据日期或项目清单有误')
  const ids = new Set()
  const rows = data.efforts.filter(e=>['tracked','watchlist'].includes(e.tier)&&safe(e.name)).map(e=>{
    if(!/^[a-zA-Z0-9_-]+$/.test(e.id??'')||ids.has(e.id)||!e.gta) throw Error('有重复或缺失的项目记录')
    ids.add(e.id)
    const claims = [...new Set((Array.isArray(e.claims)?e.claims:[])
      .map(claim=>stages.find(([key])=>key===claim.milestone)?.[1]).filter(Boolean))]
    const marks = stages.map(([key,label])=>claims.includes(label)?null:unit(e.gta[key]))
    return {
      id:e.id,tier:e.tier,name:e.name,marks,claims,
      fps:Number.isFinite(e.gta.fps)&&e.gta.fps>0?e.gta.fps:null,
      gpu:Array.isArray(e.gpu)?e.gpu.filter(x=>['AMD','NVIDIA','Intel'].includes(x)):[],
      date:day(e.assessedAt),changed:day(e.readmeChangedAt),stats:numbers(e.stats),
      foundation:basics.map(([key])=>unit(e.groundwork?.[key])),stability:unit(e.gta.stability)
    }
  })
  if(!rows.length) throw Error('没有可显示的记录')
  const queue=candidates(Array.isArray(data.candidates)?data.candidates:[],rows)
  const flagged = Array.isArray(data.flagged)?data.flagged:[]
  const riskCounts = {
    copies: count(flagged.find(r=>r.id==='copies')?.count),
    networks: count(flagged.find(r=>r.id==='auto-clone-networks')?.count),
    lures: count(flagged.find(r=>r.id==='auto-download-lures')?.count)
  }
  const feed = {updated:new Date(data.updated).toISOString(),rows,queue,riskCounts}
  return {...feed,history:[summary(feed)]}
}

export function summary(feed) {
  const list = ranking(feed.rows.filter(r=>r.tier==='tracked'))
  const three = list.slice(0,3)
  return {
    date:day(feed.updated),leader:three[0]?.name??null,score:three.length?progress(three[0]):null,
    average:three.length?round(three.reduce((sum,r)=>sum+progress(r),0)/three.length):null,
    active:list.length,playable:list.filter(r=>assessment(r).contiguous>=5).length,
    values:Object.fromEntries(list.map(r=>[r.id,progress(r)]))
  }
}

export function merge(previous,current) {
  if(current.updated<previous.updated) throw Error('来源日期早于本地记录')
  const days = new Map([...previous.history,...current.history].map(item=>[item.date,item]))
  const original=new Map(previous.rows.map(r=>[r.id,r]))
  const rows=current.rows.map(row=>{
    const old=original.get(row.id)
    if(!old?.probe || row.probe) return row
    return {...row,probe:old.probe}
  })
  const history=[...days.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-90)
  const scout=current.scout??previous.scout
  return {...current,rows,history,gaps:previous.gaps??[],...(scout && {scout})}
}

export function changes(history) {
  return history.map((item,index)=>{
    const previous=history[index-1]
    const movers = previous ? Object.entries(item.values).filter(([id,value])=>
      Object.hasOwn(previous.values,id) && value!==previous.values[id]).map(([id,score])=>({
        id,score,delta:round(score-previous.values[id])
      })).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)) : []
    return {...item,delta:previous&&item.score!=null&&previous.score!=null?round(item.score-previous.score):null,
      movers,
      added:previous?Object.keys(item.values).filter(id=>!(id in previous.values)).length:0,
      removed:previous?Object.keys(previous.values).filter(id=>!(id in item.values)).length:0}
  })
}
