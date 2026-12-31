import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {build,preview} from 'vite'
import {chromium} from 'playwright-core'
import {kit} from './skills/stitch-shadcn/scripts/kit.mjs'
import {dashboard} from './skills/stitch-dashboard/scripts/dashboard.mjs'
import {chainRead,validate} from './skills/stitch-dashboard/templates/src/source.mjs'
import {loop} from './skills/stitch-loop/scripts/loop.mjs'
import {quality} from './skills/stitch-review/scripts/quality.mjs'
import {native} from './skills/stitch-native/scripts/native.mjs'
import {verify,prepare} from './skills/stitch-sync/scripts/sync.mjs'
import {player,render} from './skills/stitch-walkthrough/scripts/remotion.mjs'

const json=async file=>JSON.parse(await readFile(file,'utf8'))
async function folder(t) {
  await mkdir('work',{recursive:true})
  const root=await mkdtemp(resolve('work/verify-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  return root
}
async function host(t,root) {
  await build({root,base:'./',logLevel:'error'})
  const server=await preview({root,logLevel:'error',preview:{host:'127.0.0.1',port:0,open:false}})
  t.after(()=>server.close())
  return server.resolvedUrls.local[0]
}

test('shadcn block retains its source, aliases and dependencies for import',async t=>{
  const dir=join(await folder(t),'kit')
  const item=await kit(dir)
  const included=await json(join(dir,'public/r/records-table.json'))
  const config=await json(join(dir,'components.json'))
  const manifest=await json(join(dir,'registry.json'))
  assert.equal(config.aliases.ui,'@/components/ui')
  assert.ok(included.dependencies.includes('@tanstack/react-table'))
  assert.equal(manifest.items[0].name,item.name)
  assert.equal(included.files.length,6)
  for(const file of included.files)assert.equal(file.content,await readFile(join(dir,file.path),'utf8'))
})

test('Vite dashboard filters, sorts, paginates, exports and recovers after errors on desktop and touch',async t=>{
  const dir=join(await folder(t),'desk')
  const meta=await dashboard('examples/second.html','examples/records.json',dir)
  assert.deepEqual(meta,{accent:'#143f68',title:'到站提醒',rows:12})
  const url=await host(t,dir)
  const browser=await chromium.launch({channel:'chrome'})
  t.after(()=>browser.close())
  const response=await json('examples/records.json')
  for(const width of [1280,390,320]){
    const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<500,
      reducedMotion:width===1280?'no-preference':'reduce'})
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.goto(url)
    await page.getByText('12 条记录').waitFor({timeout:5000})
    assert.equal(await page.locator('tbody tr').count(),5)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()),'#143f68')
    if(process.env.CAPTURE&&width!==320){
      await page.waitForFunction(()=>document.querySelector('.summary b span[aria-hidden]')?.textContent==='993')
      await page.screenshot({path:width===390?'examples/demo/mobile.png':'examples/demo/overview.png',fullPage:true})
    }
    if(width<500)await button('只看2 号线').tap()
    else await button('只看2 号线').press('Enter')
    await page.getByText('5 条记录').waitFor({timeout:4000})
    await button('全部').click()
    await button('下一页').click()
    await page.getByText('2 / 3').waitFor({timeout:4000})
    await button('上一页').click()
    await button('提醒次数').click()
    assert.equal(await page.locator('tbody tr:first-child td:nth-child(3)').textContent(),'132')
    await button('提醒次数').click()
    assert.equal(await page.locator('tbody tr:first-child td:nth-child(3)').textContent(),'36')
    const search=page.getByLabel('查找记录')
    await search.fill('东门')
    await page.getByText('1 条记录').waitFor({timeout:4000})
    await button('查看 东门站').click()
    await page.getByRole('dialog').waitFor({timeout:4000})
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(),0)
    const download=page.waitForEvent('download')
    await button('导出 CSV').click()
    const csv=await readFile(await(await download).path(),'utf8')
    assert.match(csv,/东门站/)
    assert.doesNotMatch(csv,/南市/)
    await search.fill('不存在的站点')
    await button('清除搜索').click()
    await button('查看设计').click()
    await page.getByRole('dialog').getByText('开启提醒').waitFor({timeout:4000})
    await page.keyboard.press('Escape')
    await page.route('**/data.json',route=>route.fulfill({status:503}))
    await button('更新数据').click()
    await page.getByRole('alert').waitFor({timeout:4000})
    assert.equal(await page.locator('tbody tr').count(),5)
    await page.unroute('**/data.json')
    await page.route('**/data.json',route=>route.fulfill({json:{...response,rows:[]}}))
    await button('更新数据').click()
    await page.getByText(/还没有记录/).waitFor({timeout:4000})
    await page.unroute('**/data.json')
    await button('更新数据').click()
    await page.getByText('12 条记录').waitFor({timeout:4000})
    assert.deepEqual(errors,[])
    await page.close()
  }
})

test('optional RPC reads only two public methods at a pinned block and never asks for signing',async t=>{
  const methods=[]
  const server=createServer(async(req,res)=>{
    let data=''
    for await (const chunk of req)data+=chunk
    const {id,method,params}=JSON.parse(data)
    methods.push([method,params])
    res.end(JSON.stringify({jsonrpc:'2.0',id,result:id===1?'0xa':'0xf000000000000000000'}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const endpoint='http://127.0.0.1:'+server.address().port
  const address='0x'+'0'.repeat(40)
  const reply=await chainRead(endpoint,address)
  assert.deepEqual(methods,[['eth_blockNumber',[]],['eth_getBalance',[address,'0xa']]])
  assert.deepEqual(reply,{block:'10',wei:BigInt('0xf000000000000000000').toString()})
  await assert.rejects(chainRead(endpoint,'test'),/地址/)
  const invalid=await json('examples/records.json')
  invalid.rows[0].count=-2
  assert.throws(()=>validate(invalid),/数值/)
})

test('local multipage loop repairs missing navigation, tests real touch and keyboard, writes snapshots',async t=>{
  const out=join(await folder(t),'walk')
  const log=await loop('examples/site.json','examples',out)
  assert.equal(log.length,2)
  assert.ok(log[0].problems.every(item=>item.kind==='links'&&item.label==='更换站点'))
  assert.equal(log[1].checks.length,4)
  assert.deepEqual(log[1].problems,[])
  assert.ok((await readFile(join(out,'checks/2-second-390.png'))).length>100)
  const draft=await loop('examples/site.json','--draft',join(await folder(t),'draft'))
  assert.equal(draft.at(-1).checks.length,4)
})

test('local code → snapshot → design → ordered requests → independent read-back',async t=>{
  const out=join(await folder(t),'transfer')
  const result=await prepare('examples/site.json','examples',out)
  assert.equal(result.length,2)
  const plan=join(out,'plan/upload.json')
  const steps=await json(plan)
  const files=steps.filter(op=>op.name==='file_save').flatMap(op=>op.arguments.files)
  const html=files.filter(file=>file.mimeType==='text/html')
  assert.equal(html.length,2)
  assert.match(html[0].content,/Content-Security-Policy/)
  const file=join(out,'readback.json')
  await writeFile(file,JSON.stringify({structuredContent:{files:html}}))
  assert.equal((await verify(plan,file)).passed,true)
  await writeFile(file,JSON.stringify({content:[{type:'text',text:JSON.stringify({files:[{...html[0],content:'changed'}]})}]}))
  const compared=await verify(plan,file)
  assert.equal(compared.passed,false)
  assert.deepEqual(compared.screens.map(x=>x.state),['changed','missing'])
  const tokens=await json(join(out,'theme/tokens.json'))
  assert.ok(tokens.contrast['主操作']>=4.5)
  assert.equal(tokens.variables['--paper'],'#e6ebef')
})

test('native project converts real pages and implements an independent back stack',async t=>{
  const out=join(await folder(t),'native')
  const routes=await native('examples/site.json','examples',out)
  const {navigate}=await import(pathToFileURL(join(out,'navigation.mjs')).href)
  let history=navigate([0],routes[0].routes['action-1'],routes.length)
  assert.deepEqual(history,[0,1])
  history=navigate(history,routes[1].missing[0].target,routes.length)
  assert.deepEqual(history,[0,1,0])
  assert.deepEqual(navigate(history,'back',routes.length),[0,1])
  assert.throws(()=>navigate(history,5,2),/未知/)
  await build({root:out,configFile:false,logLevel:'error',build:{
    lib:{entry:join(out,'App.jsx'),formats:['es'],fileName:'App'},rolldownOptions:{external:['react','react-native']}
  }})
})

test('rendered design audit catches the weak colour before the theme change',async()=>{
  const weak=await quality('examples/first.html')
  const fixed=await quality('examples/second.html')
  assert.ok(weak.every(r=>r.issues.some(i=>i.type==='contrast')&&r.issues.some(i=>i.type==='viewport')))
  assert.ok(fixed.every(r=>!r.issues.length))
})

test('real Remotion Player scenes render to 96 frames of silent H.264',async t=>{
  const root=await folder(t),out=join(root,'film'),mp4=join(root,'clip.mp4')
  const count=await player(['examples/first.html','examples/second.html'],out)
  await render(out,mp4,count)
  const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=nb_frames,codec_name,duration','-of','json',mp4]))
  assert.equal(streams.length,1)
  assert.equal(streams[0].codec_name,'h264')
  assert.equal(+streams[0].nb_frames,96)
  assert.equal(+streams[0].duration,4)
})
