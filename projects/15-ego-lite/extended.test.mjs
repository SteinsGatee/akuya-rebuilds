import { test, before, after } from 'node:test';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { Cabinet, createSpace, readSpace } from './browser.mjs';
import { steps, validate } from './actions.mjs';
import { shop } from './examples/shop.mjs';

const old = process.env.HOME;
const home = mkdtempSync(join(tmpdir(),'cabinet-next-'));
process.env.HOME = home;
const store = shop();
let url, main;
const site = createServer((req, res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if (req.url === '/inner') {
    res.end('<label>站点 <input placeholder="城市名"></label><button onclick="document.querySelector(`output`).innerText=`已确认`">确认</button><output></output>');
  } else if (req.url === '/child') {
    res.end('<iframe title="内层" src="/inner"></iframe>');
  } else if (req.url === '/simple') {
    res.end('<h1>下一页</h1>');
  } else {
    res.end(`<!doctype html><meta charset="utf-8">
      <h1>行程偏好</h1><iframe title="外层" height="220" src="/child"></iframe>
      <label>纸质票 <input type="checkbox"></label>
      <label>登录密码 <input type="password" value="test-not-real"></label>
      <button data-testid="schedule" onclick="setTimeout(()=>document.querySelector('footer').textContent='完成',45)">排队</button>
      <button>同名</button><button>同名</button>
      <button onmouseover="this.textContent='已悬停'">服务</button>
      <button ondblclick="this.textContent='两次'">双击</button>
      <div style="height:1450px"></div><footer>等待</footer>`);
  }
});
before(async()=>{
  for (const item of [store,site]) {
    item.listen(0,'127.0.0.1');
    await once(item,'listening');
  }
  url='http://127.0.0.1:'+store.address().port;
  main='http://127.0.0.1:'+site.address().port;
});
after(()=>{
  store.close(); site.close();
  process.env.HOME=old; rmSync(home,{recursive:true});
});

async function instance(t, name) {
  createSpace(name,[url,main]);
  const cabinet = await Cabinet.open(name);
  t.after(()=>cabinet.close());
  return cabinet;
}

async function cli(args, input='') {
  const proc=spawn(process.execPath,['cabinet.mjs',...args]);
  let stdout='', stderr='';
  proc.stdout.on('data', b=>{stdout+=b;});
  proc.stderr.on('data', b=>{stderr+=b;});
  proc.stdin.end(input);
  const [status]=await once(proc,'close');
  assert.equal(status,0,stderr);
  return stdout.trim().split('\n').map(line=>JSON.parse(line));
}

test('nested frame refs, named locators, waiting, checkbox and scroll',async t=>{
  const c=await instance(t,'actions');
  const first=await c.execute('open',{url:main});
  const tab=first.tab;
  const current=await c.execute('wait_for',{tab,by:{label:'纸质票'}});
  const inner=current.frames.find(f=>f.url===main+'/inner');
  assert.ok(inner && inner.parent !== 'main');
  const find = async by => (await c.execute('locate',{tab,by})).ref;
  let result=await c.execute('fill',{tab,ref:await find({frame:inner.id,placeholder:'城市名'}),text:'天津'});
  assert.ok(result.items.find(i=>i.frame===inner.id && i.name==='确认'));
  result=await c.execute('click',{tab,ref:await find({frame:inner.id,role:'button',name:'确认'})});
  assert.match(result.text,/已确认/);
  await assert.rejects(c.execute('locate',{tab,by:{label:'登录密码'}}),/手动处理/);
  assert.doesNotMatch(JSON.stringify(result),/test-not-real/);
  await assert.rejects(c.execute('locate',{tab,by:{role:'button',name:'同名'}}),/strict mode/);
  assert.ok(await find({role:'button',name:'同名',index:1}));
  for (const action of ['check','uncheck']) {
    result=await c.execute(action,{tab,ref:await find({label:'纸质票'})});
    assert.equal(result.items.find(i=>i.name==='纸质票').checked,action==='check');
  }
  result=await c.execute('hover',{tab,ref:await find({text:'服务'})});
  assert.match(result.text,/已悬停/);
  result=await c.execute('dblclick',{tab,ref:await find({text:'双击'})});
  assert.match(result.text,/两次/);
  await c.execute('click',{tab,ref:await find({testId:'schedule'})});
  await c.execute('wait_for',{tab,by:{text:'等待'},state:'hidden'});
  assert.match((await c.execute('wait_for',{tab,by:{text:'完成'}})).text,/完成/);
  result=await c.execute('scroll',{tab,pixels:430});
  assert.ok(result.position.top>0);
  const full=await c.execute('screenshot',{tab,fullPage:true});
  assert.ok(Buffer.from(full.image,'base64').readUInt32BE(20) > 1400);
});

test('declarative plan saves real files and refuses overwrites or path traversal',async t=>{
  const c=await instance(t,'ship');
  const plan=JSON.parse(readFileSync('examples/delivery.json','utf8').replaceAll('http://127.0.0.1:4319',url));
  const state=await steps(c,plan);
  assert.equal(state.closed,'t2');
  const folder=readSpace('ship').exports;
  const csv=join(folder,'发货单.csv');
  const data=readFileSync(csv,'utf8');
  assert.equal(data,'sku,quantity\nPaper-12,3\n');
  assert.equal(readFileSync(join(folder,'送达偏好.png')).subarray(1,4).toString(),'PNG');
  const tab='t1';
  const by={role:'link',name:'下载发货单'};
  const {ref}=await c.execute('locate',{tab,by});
  await assert.rejects(c.execute('download',{tab,ref,filename:'../escape.csv'}),/路径/);
  await assert.rejects(c.execute('download',{tab,ref,filename:'发货单.csv'}),/存在/);
  assert.equal(existsSync(join(dirname(folder),'escape.csv')),false);
  assert.equal(readFileSync(csv,'utf8'),data);
});

test('multi-tab history, explicit origins and named tabs',async t=>{
  const c=await instance(t,'paths');
  const state=await steps(c,[{action:'open',url:main,as:'work'},{action:'open',url,as:'order'},
    {action:'navigate',tab:'work',url:main+'/simple'},{action:'back'},{action:'forward'},
    {action:'reload'},{action:'wait_url',url:main+'/simple'},{action:'activate',tab:'order'}]);
  assert.equal(state.tab,'t2');
  assert.match(state.text,/纸品柜台/);
  await assert.rejects(c.execute('navigate',{tab:'t2',url:'file:///tmp/nonexistent'}),/授权/);
  await assert.rejects(steps(c,[{action:'run_steps',steps:[]}]),/嵌套/);
  assert.throws(()=>validate('scroll',{tab:'t1',pixels:500000}),/无效/);
});

test('distinct persistent spaces operate concurrently on the same host',async()=>{
  for (const name of ['east','west']) createSpace(name,[url]);
  const file=join(home,'tasks.json');
  writeFileSync(file,readFileSync('examples/parallel.json','utf8').replaceAll('http://127.0.0.1:4319',url));
  const [east,west]=await cli(['parallel',file]);
  assert.match(east.result.text,/南京/);
  assert.match(west.result.text,/成都/);
  assert.doesNotMatch(west.result.text,/南京/);
});

test('MCP batch returns the final page and exposes no general scripting primitive',async()=>{
  createSpace('flow',[url]);
  const steps=[{action:'open',url},{action:'fill',target:{label:'收货城市'},text:'广州'},
    {action:'click',target:'记住偏好'},{action:'wait',text:'广州 · 上午'}];
  const req=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params});
  const [,list,result]=await cli(['mcp','flow'],[req(1,'initialize',{}),req(2,'tools/list',{}),
    req(3,'tools/call',{name:'run_steps',arguments:{steps}})].join('\n'));
  assert.equal(list.result.tools.some(t=>/eval|password|storage|cookie/.test(t.name)),false);
  assert.match(result.result.content[0].text,/广州 · 上午/);
});

test('direct functions run the receipt workflow, stay scoped and close the profile even on an error',async()=>{
  const {withSpace}=await import('./api.mjs');
  const {verifyOrder}=await import('./examples/receipt.mjs');
  createSpace('library',[url]);
  let previous;
  const proof=await withSpace('library',async browser=>{
    assert.equal(browser.context,undefined);
    assert.equal(browser.evaluate,undefined);
    const result=await verifyOrder(browser,url);
    const tabs=await browser.tabs();
    assert.equal(tabs.length,1);
    previous=browser.tab(tabs[0].tab);
    assert.equal((await previous.screenshot()).subarray(1,4).toString(),'PNG');
    await assert.rejects(previous.navigate(main),/授权/);
    return result;
  });
  assert.equal(readFileSync(proof.files[0],'utf8'),'sku,quantity\nPaper-12,3\n');
  assert.ok(readFileSync(proof.files[1]).length>128);
  await assert.rejects(previous.read(),/已关闭/);
  await assert.rejects(withSpace('library',async browser=>{
    const page=await browser.open(url);
    assert.match((await page.read()).text,/杭州 · 下午/);
    throw Error('controlled failure');
  }),/controlled failure/);
  await withSpace('library',async browser=>assert.equal((await browser.tabs()).length,0));
});
