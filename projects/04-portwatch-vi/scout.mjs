// Public project metadata only. Commit messages, project paths and third-party URLs never enter the UI data.
import { readFeed, candidates, summary } from './src/feed.mjs'

const github='https://api.github.com'
const tracker='4lwayz/portwatch-vi'
const slug=/^[\w.-]+\/[\w.-]+$/
const count = n=>Number.isSafeInteger(n)&&n>=0?n:null
const iso = s=>Number.isFinite(Date.parse(s))?new Date(s).toISOString().slice(0,10):null
const day = ()=>new Date().toISOString().slice(0,10)
export function publicGet(fetcher=fetch) {
  let remaining=Infinity
  return async url=>{
    const allowed=[github,'https://raw.githubusercontent.com','https://gitlab.com']
    const origin=new URL(url).origin
    if(!allowed.includes(origin)) throw Error('未知元数据来源')
    const headers={Accept:'application/json'}
    if(origin===github) {
      if(remaining<1) throw Error('GitHub 公开接口额度已用完')
      if(process.env.GITHUB_TOKEN) headers.Authorization='Bearer '+process.env.GITHUB_TOKEN
    }
    const response=await fetcher(url,{headers,signal:AbortSignal.timeout(15000),redirect:'error'})
    if(origin===github && response.headers.get('x-ratelimit-remaining')!=null) {
      remaining=Number(response.headers.get('x-ratelimit-remaining'))
    }
    return response
  }
}

export async function history(get, days = 21) {
  const heads = new Map()
  for(let page=1;page<=3 && heads.size<days;page++) {
    const url=github+'/repos/'+tracker+'/commits?path=data/tracker.json&per_page=100&page='+page
    const r=await get(url)
    if(!r.ok) throw Error('历史索引不可用 HTTP '+r.status)
    const list=await r.json()
    for(const commit of list){
      const date=iso(commit.commit?.committer?.date)
      if(date && /^[0-9a-f]{40}$/.test(commit.sha) && !heads.has(date) && heads.size<days) heads.set(date,commit.sha)
    }
    if(list.length<100) break
  }
  const result=[],failed=[]
  const tasks=[...heads]
  async function read() {
    while(tasks.length) {
      const [date,id]=tasks.shift()
      try {
        const r=await get('https://raw.githubusercontent.com/'+tracker+'/'+id+'/data/tracker.json')
        if(!r.ok) throw Error('revision')
        const data=await r.json()
        const feed=readFeed(data)
        if(!feed.rows.some(row=>row.marks.slice(3).some(v=>v!==null))) throw Error('incompatible stage definitions')
        result.push(summary(feed))
      } catch {failed.push(date)}
    }
  }
  await Promise.all([read(),read(),read()])
  if(!result.length) throw Error('历史版本没有可比较的数据，保留旧快照')
  return {result,failed:failed.sort()}
}

export async function discover(get,rows) {
  const scan={date:day(),sources:[],records:[],duplicate:0,unsafe:0,thin:0}
  const searches=[
    ['GitHub',github+'/search/repositories?'+new URLSearchParams({q:'"GTA VI" compatibility in:name,description fork:false archived:false',per_page:50})],
    ['GitLab','https://gitlab.com/api/v4/projects?'+new URLSearchParams({search:'portwatch',visibility:'public',per_page:50})]
  ]
  for(const [name,url] of searches) {
    try {
      const response=await get(url)
      if(!response.ok) throw Error('HTTP '+response.status)
      const data=await response.json()
      const records=name==='GitHub'?data.items:data
      if(!Array.isArray(records)) throw Error('格式不匹配')
      const result=candidates(records,[...rows,...scan.records],name)
      scan.records.push(...result.records)
      for(const field of ['duplicate','unsafe','thin']) scan[field]+=result[field]
      scan.sources.push({name,status:'ok',total:records.length})
    } catch (error) {
      scan.sources.push({name,status:/^HTTP \d+$/.test(error.message)?error.message:'不可用'})
    }
  }
  return scan
}

export async function availability(get,row,repo) {
  if(!slug.test(repo??'') || repo.split('/').some(s=>['.','..'].includes(s))) return row
  const checked=day()
  try {
    const r=await get(github+'/repos/'+repo)
    if([451,404].includes(r.status)) return {...row,probe:{state:r.status===451?'restricted':'missing',checked}}
    if(!r.ok) throw Error('metadata')
    const data=await r.json()
    if(data.private!==false) throw Error('not public')
    return {...row,probe:{checked,state:data.archived?'archived':'open',stars:count(data.stargazers_count),
      forks:count(data.forks_count),issues:count(data.open_issues_count),pushed:iso(data.pushed_at)}}
  } catch {
    return {...row,probe:{...(row.probe??{state:'error'}),failedAt:checked}}
  }
}

export async function probe(get,feed,raw) {
  const repos=new Map(raw.efforts.map(r=>[r.id,r.repo]))
  const results=[]
  // Serialize API requests and check availability first; recent activity is secondary.
  for(const row of feed.rows) results.push(await availability(get,row,repos.get(row.id)))
  const since=new Date(Date.now()-7*86400000).toISOString()
  for(const row of results) {
    if(row.probe?.state!=='open' || row.probe.failedAt || !row.probe.pushed) continue
    if(row.probe.pushed<since.slice(0,10)) {row.probe.weekly=0;continue}
    try {
      const r=await get(github+'/repos/'+repos.get(row.id)+'/commits?per_page=1&since='+encodeURIComponent(since))
      if(!r.ok) throw Error('commits')
      const last=r.headers.get('link')?.split(',').find(x=>x.includes('rel="last"'))
      const page=last && new URL(last.match(/<([^>]+)>/)[1]).searchParams.get('page')
      row.probe.weekly=page?count(Number(page)):(await r.json()).length
    } catch {row.probe.weekly=null}
  }
  return results
}
