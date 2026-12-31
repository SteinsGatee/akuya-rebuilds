import {readFeed,endpoint,merge} from './src/feed.mjs'
import {discover,history,probe,publicGet} from './scout.mjs'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {parseArgs} from 'node:util'

export async function update(raw,previous,flags={},get=publicGet()) {
  const parsed=readFeed(raw)
  const feed=merge(previous,parsed)
  if(flags.history) {
    const past=await history(get)
    const saved=new Map([...previous.history,...past.result,...parsed.history].map(item=>[item.date,item]))
    feed.history=[...saved.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(-90)
    feed.gaps=past.failed
  } else feed.gaps=previous.gaps??[]
  if(flags.discover) {
    const scan=await discover(get,[...feed.rows,...feed.queue.records])
    const unavailable=scan.sources.filter(x=>x.status!=='ok').map(x=>x.name)
    const old=previous.scout?.records.filter(i=>unavailable.includes(i.platform))??[]
    feed.scout={...scan,records:[...scan.records,...old.filter(x=>!scan.records.some(r=>r.name===x.name))]}
  }
  if(flags.probe) feed.rows=await probe(get,feed,raw)
  return feed
}

if(import.meta.main) {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    history:{type:'boolean'},probe:{type:'boolean'},discover:{type:'boolean'},'dry-run':{type:'boolean'}
  }})
  if(positionals.length>1) throw Error('只接受一个本地 tracker.json 文件')
  const get=publicGet()
  const input=positionals[0]
  const snapshot=new URL('./src/snapshot.json',import.meta.url)
  const previous=JSON.parse(await readFile(snapshot,'utf8'))
  const raw=input?JSON.parse(await readFile(input,'utf8')):await (async()=>{
    const response=await get(endpoint)
    if(!response.ok) throw Error('来源不可用 HTTP '+response.status)
    return response.json()
  })()
  const feed=await update(raw,{...previous,history:previous.history??[]},values,get)
  if(!values['dry-run']) {
    const temp=new URL('./src/snapshot.next.json',import.meta.url)
    await writeFile(temp,JSON.stringify(feed,null,2)+'\n')
    await rename(temp,snapshot)
  }
  const checked=feed.rows.filter(r=>r.probe?.checked&&!r.probe.failedAt)
  console.log(feed.updated,feed.rows.length,'条记录，',feed.history.length,'个可比日期，',checked.length,'个仓库已核对')
  if(feed.gaps.length) console.log('不可比较的日期',feed.gaps.join('、'))
  if(feed.scout) console.log('发现来源',feed.scout.sources,'另有',feed.scout.records.length,'个候选')
}
