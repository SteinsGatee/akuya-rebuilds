import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,writeFile,readFile,rm } from 'node:fs/promises'
import { join } from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {build,preview,createServer} from 'vite'
import {chromium} from 'playwright-core'
import snapshot from './src/snapshot.json' with {type:'json'}
import {readFeed,assessment,ranking,candidates,changes,merge,endpoint,repository} from './src/feed.mjs'
import {availability,discover,history,probe,publicGet} from './scout.mjs'
import {render} from './render.mjs'

const day='2026-12-11'
const make=(gta={},other={})=>({updated:day,efforts:[{id:'demo',tier:'tracked',name:'Demo',gta,...other}]})
const read=(...args)=>readFeed(make(...args)).rows[0]
const reply=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers})

test('local milestone score is bounded, stops at the first missing stage, and withholds flagged claims',()=>{
  const all={loads:1,boots:1,menu:1,world:1,playable:1,story:1,stability:1,fps:60}
  assert.equal(assessment(read(all)).score,100)
  assert.equal(assessment(read({...all,boots:0.5})).score,32.5)
  assert.equal(assessment(read({...all,menu:null})).score,40)
  const disputed=read(all,{claims:[{milestone:'world',text:'untrusted'}]})
  assert.deepEqual(disputed.claims,['场景'])
  assert.equal(assessment(disputed).score,50)
  const base=read({}, {groundwork:{loader:1,shaders:1,graphics:1,proven:1}})
  assert.equal(assessment(base).score,25)
  assert.equal(assessment(read({...all,fps:15})).score,85)
  assert.equal(assessment(read({...all,story:0,fps:0})).score,70)
  assert.equal(assessment(read({loads:-2,boots:20})).score,0)
})

test('no private, copied, unrelated or download-lure projects enter the candidate list',async()=>{
  const text = 'GTA VI compatibility research'
  const entry={name:'Example-Lab',language:'Rust',description:text,stargazers_count:5,size:60}
  const rows=[entry,{...entry,name:'EXAMPLE-lab'},{...entry,name:'Trial',fork:true},
    {...entry,name:'Other',description:'unrelated'},
    {...entry,name:'Bad',description:text+' download installer'},
    {...entry,name:'Secret',private:true},{...entry,name:'<img>'}]
  const out=candidates(rows,[],'GitHub')
  assert.equal(out.records.length,1)
  assert.equal(out.duplicate,2)
  assert.equal(out.thin,1)
  assert.equal(out.unsafe,3)
  const found=await discover(async url=>url.includes('github.com')?reply({items:rows}):reply({},503),[])
  assert.equal(found.records.length,1)
  assert.equal(found.sources[1].status,'HTTP 503')
  assert.doesNotMatch(JSON.stringify(found),/installer|Secret|unrelated/)
  await assert.rejects(publicGet()('https://example.org/metadata'),/未知元数据/)
})

test('repository status is distinct from community progress and late data never wins',async()=>{
  const row=read({loads:1})
  const old=await availability(async()=>reply({},451),row,'paper/example')
  assert.equal(repository(old).state,'restricted')
  const stale=await availability(async()=>reply({},403),old,'paper/example')
  assert.ok(stale.probe.failedAt)
  assert.equal(repository(stale).state,'restricted')
  const gone=await availability(async()=>reply({},404),row,'paper/example')
  assert.equal(repository(gone).state,'missing')
  const raw=make({loads:1},{repo:'paper/example'})
  const list=await probe(async url=>url.includes('/commits')?reply([{}],200,{link:'<https://api.github.com/repos/paper/example/commits?page=27>; rel="last"'}):
    reply({private:false,stargazers_count:10,pushed_at:new Date().toISOString()}),readFeed(raw),raw)
  assert.equal(list[0].probe.weekly,27)
  assert.equal(ranking(list,{state:'open'}).length,1)
  assert.throws(()=>merge(readFeed(raw),readFeed({...raw,updated:'2025-01-01'})),/早于/)
})

test('history uses one applicable source revision per day and records gaps',async()=>{
  const fake=async url=>{
    if(url.includes('/commits?')) return reply(['12','11','10'].map((value,i)=>({
      sha:String(i).repeat(40),commit:{committer:{date:'2026-12-'+value}}
    })))
    if(url.includes('2'.repeat(40))) return reply({},404)
    const next=make({loads:1,boots:1,menu:1,world:url.includes('0'.repeat(40))?1:0})
    return reply({...next,updated:url.includes('0'.repeat(40))?'2026-12-12':'2026-12-11'})
  }
  const past=await history(fake,3)
  assert.equal(past.result.length,2)
  assert.deepEqual(past.failed,['2026-12-10'])
  assert.equal(changes(past.result.sort((a,b)=>a.date.localeCompare(b.date)))[1].delta,10)
})

test('readable archive escapes titles, supports subpaths and emits real per-day feeds',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'pit-static-'))
  t.after(()=>rm(temp,{recursive:true,force:true}))
  const copy=structuredClone(snapshot)
  copy.history.at(-1).leader='<unsafe&test>'
  const links=await render(copy,temp,'https://example.org/pit/')
  const rss=await readFile(join(temp,'news/feed.xml'),'utf8')
  assert.match(rss,/&lt;unsafe&amp;test&gt;/)
  assert.ok(rss.includes('https://example.org/pit/news/'))
  assert.equal((rss.match(/<item>/g)||[]).length,copy.history.length)
  assert.equal(links.length,copy.history.length+3)
  const page=await readFile(join(temp,'readable/index.html'),'utf8')
  assert.doesNotMatch(page,/<script/)
  assert.match(page,/VIctory/)
  await assert.rejects(render(copy,temp,'javascript:bad'),/HTTP/)
})

test('timeline controls, watch persistence, evidence, XML and direct file-open work in Chrome',async t=>{
  const server=await preview({preview:{host:'127.0.0.1',port:0,open:false}})
  t.after(()=>server.close())
  const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome'})
  t.after(()=>browser.close())
  const url=server.resolvedUrls.local[0]
  for(const width of [1366,390,320]) {
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce',hasTouch:width<=390})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.route(endpoint,route=>route.fulfill({status:503}))
    await page.goto(url)
    const noOverflow=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await page.getByRole('button',{name:'查看每日变化'}).click()
    await page.getByLabel('趋势日期').press('Home')
    await page.getByText('同一把尺，逐日回看').waitFor()
    assert.equal(await page.locator('.chart-frame time').textContent(),snapshot.history[0].date)
    await page.locator('.daily button').first().click()
    assert.equal(await page.locator('.chart-frame time').textContent(),snapshot.history.at(-1).date)
    await page.getByRole('button',{name:'只看有变动的日期'}).click()
    const changed=changes(snapshot.history).filter(d=>d.movers.length||d.added||d.removed)
    assert.equal(await page.locator('.daily button').count(),changed.length)
    const withMoves=changed.find(d=>d.movers.length)??changed[0]
    if(withMoves) {
      await page.locator('.daily button').filter({hasText:withMoves.date}).click()
      assert.equal(await page.locator('.movers span').count(),withMoves.movers.length)
    }
    await noOverflow()
    if(width===1366&&process.env.CAPTURE) {
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({path:'examples/history.png'})
    }
    await page.getByRole('button',{name:/候选池/}).click()
    await page.locator('.candidates button').first().click()
    await page.reload()
    await page.getByRole('button',{name:/候选池/}).click()
    await page.getByRole('button',{name:'只看我的关注'}).click()
    assert.equal(await page.locator('.candidates button').count(),1)
    await noOverflow()
    await page.getByRole('button',{name:'核实与防骗'}).click()
    await page.getByText('这里没有游戏下载').waitFor()
    assert.equal(await page.locator('.evidence article').count(),3)
    await noOverflow()
    await page.getByRole('button',{name:/进度榜/}).click()
    await page.getByLabel('仓库状态').selectOption('restricted')
    assert.equal(await page.locator('.line').count(),ranking(snapshot.rows.filter(r=>r.tier==='tracked'),{state:'restricted'}).length)
    await page.locator('.line').first().click()
    assert.equal(await page.locator('.detail li').count(),6)
    await page.getByText('分数怎么算').waitFor()
    await noOverflow()
    const xml=await page.evaluate(async()=>{
      const docs=await Promise.all(['./news/feed.xml','./sitemap.xml'].map(async path=>new DOMParser().parseFromString(await(await fetch(path)).text(),'application/xml')))
      return docs.map(d=>[d.querySelectorAll('parsererror').length,d.querySelectorAll('item,url').length])
    })
    assert.deepEqual(xml,[[0,snapshot.history.length],[0,snapshot.history.length+3]])
    assert.deepEqual(errors,[])
    await page.close()
  }
  const tmp=await mkdtemp(join(tmpdir(),'pit-file-'))
  t.after(()=>rm(tmp,{recursive:true,force:true}))
  const {output}=await build({base:'./',logLevel:'error',build:{write:false,modulePreload:false,assetsInlineLimit:1e6,rolldownOptions:{output:{codeSplitting:false}}}})
  const entry=output.find(item=>item.type==='chunk'&&item.isEntry)
  const css=output.find(item=>item.fileName.endsWith('.css'))
  const html=output.find(item=>item.fileName==='index.html').source
    .replace(/<script type="module"[^>]+src="[^"]+"><\/script>/,()=>'<script type="module">'+entry.code.replace(/<\/script/gi,'<\\/script')+'</script>')
    .replace(/<link rel="stylesheet"[^>]+>/,()=>'<style>'+css.source+'</style>')
  const file=join(tmp,'board.html')
  await writeFile(file,html)
  const offline=await browser.newPage({reducedMotion:'reduce'})
  let requests=0
  await offline.route(/^https?:/,route=>{requests++;return route.fulfill({status:503})})
  await offline.goto(pathToFileURL(file).href)
  await offline.getByLabel('查找项目').fill('VIctory')
  await offline.locator('.line').first().click()
  assert.equal(await offline.locator('.detail li').count(),6)
  assert.equal(requests,0)
  await offline.getByRole('button',{name:'刷新数据'}).click()
  await offline.getByText('刷新失败，保留上次记录').waitFor()
  assert.equal(requests,1)
})

test('dev server exposes the same readable pages as the production build',async t=>{
  const server=await createServer({server:{host:'127.0.0.1',port:0,open:false},logLevel:'error'})
  t.after(()=>server.close())
  await server.listen()
  const base=server.resolvedUrls.local[0]
  const raw=await fetch(base+'readable/index.html')
  const html=await raw.text()
  assert.match(html,/VIctory/)
  assert.doesNotMatch(html,/<script/)
  const feed=await fetch(base+'news/feed.xml')
  assert.match(feed.headers.get('Content-Type'),/xml/)
  assert.match(await feed.text(),/<rss version="2.0">/)
})
