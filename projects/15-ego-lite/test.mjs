import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shop } from './examples/shop.mjs';
import { Cabinet, createSpace } from './browser.mjs';

const original = process.env.HOME;
const privateHome = mkdtempSync(join(tmpdir(), 'cabinet-'));
process.env.HOME = privateHome;
const a = shop();
const b = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
  res.end('<label>密码 <input type=password value="hidden-pass"></label><input type=file><button disabled>收货</button>');
});
let address, restricted;
before(async () => {
  for (const site of [a,b]) {
    site.listen(0, '127.0.0.1');
    await once(site,'listening');
  }
  address = 'http://127.0.0.1:' + a.address().port;
  restricted = 'http://127.0.0.1:' + b.address().port;
});
after(() => {
  a.close();
  b.close();
  process.env.HOME = original;
  rmSync(privateHome, {recursive:true});
});

const ref = (state, name) => state.items.find(x => x.name === name)?.ref;
const cli = async (args, lines='') => {
  const processHandle = spawn(process.execPath,['cabinet.mjs',...args]);
  let text='', errors='';
  processHandle.stdout.on('data', b => { text+=b; });
  processHandle.stderr.on('data', b => { errors+=b; });
  processHandle.stdin.end(lines);
  const [code] = await once(processHandle, 'close');
  assert.equal(code, 0, errors);
  return text.trim().split('\n');
};

test('requires dedicated profiles with exact approved origins', () => {
  assert.throws(() => createSpace('../Default',[address]));
  assert.throws(() => createSpace('work',[]));
  assert.throws(() => createSpace('work',['file:///tmp/secret']));
  assert.throws(() => createSpace('work',[address+'/checkout']));
  assert.throws(() => createSpace('work',['https://name:pass@example.com']));
  createSpace('work',[address]);
  assert.throws(() => createSpace('work',[restricted]));
});

test('interactive sessions persist across restarts and stay isolated across profiles', async () => {
  createSpace('desk',[address]);
  const first = await Cabinet.open('desk');
  try {
    const s = await first.execute('open',{url:address+'/?debug=private'});
    assert.equal(s.url, address+'/');
    assert.match(s.text,/暂无偏好/);
    const tab = s.tab;
    const ref1 = ref(s,'收货城市');
    const edited = await first.execute('fill',{tab,ref:ref1,text:'杭州'});
    await assert.rejects(first.execute('click',{tab,ref:ref1}),/过期/);
    const selected = await first.execute('select',{tab,ref:ref(edited,'送达时段'),label:'下午'});
    const after = await first.execute('click',{tab,ref:ref(selected,'记住偏好')});
    assert.match(after.text,/杭州 · 下午/);
    const secondTab = await first.execute('open',{url:address});
    assert.notEqual(secondTab.tab,tab);
    assert.equal((await first.execute('tabs')).tabs.length,2);
    await first.execute('close',{tab:secondTab.tab});
    await assert.rejects(first.execute('snapshot',{tab:secondTab.tab}),/未知标签页/);
    const screenshot = await first.execute('screenshot',{tab});
    assert.equal(Buffer.from(screenshot.image,'base64').subarray(1,4).toString(),'PNG');
    await assert.rejects(first.execute('open',{url:restricted}),/授权/);
    await assert.rejects(first.execute('open',{url:'file:///etc/hosts'}),/授权/);
  } finally { await first.close(); }
  const again = await Cabinet.open('desk');
  try { assert.match((await again.execute('open',{url:address})).text,/杭州 · 下午/); }
  finally { await again.close(); }
  createSpace('other',[address]);
  const fresh = await Cabinet.open('other');
  try { assert.match((await fresh.execute('open',{url:address})).text,/暂无偏好/); }
  finally { await fresh.close(); }
});

test('does not grant references to password, file and disabled inputs', async () => {
  createSpace('sensitive',[restricted]);
  const ctx = await Cabinet.open('sensitive');
  try {
    const response = await ctx.execute('open',{url:restricted});
    assert.deepEqual(response.items.map(i=>i.ref),[null,null,null]);
    assert.doesNotMatch(JSON.stringify(response),/hidden-pass/);
  } finally { await ctx.close(); }
});

test('stdio MCP returns only protocol messages and enforces action schemas', async () => {
  await cli(['new','protocol',address]);
  const req = (id,method,params) => JSON.stringify({jsonrpc:'2.0',id,method,params});
  const results = (await cli(['mcp','protocol'],[
    req(1,'initialize',{protocolVersion:'2025-06-18'}),
    req(undefined,'notifications/initialized'),
    req(2,'tools/list'),
    req(3,'tools/call',{name:'open',arguments:{url:address}}),
    req(4,'tools/call',{name:'screenshot',arguments:{tab:'t1'}}),
    req(5,'tools/call',{name:'open',arguments:{url:restricted}}),
    req(6,'tools/call',{name:'evaluate',arguments:{expression:'1+1'}}),
    req(7,'tools/call',{name:'snapshot',arguments:{tab:'t1',extra:'unknown'}}),
    '{'
  ].join('\n'))).map(x=>JSON.parse(x));
  assert.equal(results.length,8);
  assert.equal(results[0].result.protocolVersion,'2025-06-18');
  assert.ok(results[1].result.tools.some(t=>t.name==='download'));
  assert.ok(results[1].result.tools.some(t=>t.name==='run_steps'));
  assert.match(results[2].result.content[0].text,/暂无偏好/);
  assert.equal(results[3].result.content[0].mimeType,'image/png');
  assert.equal(results[4].result.isError,true);
  assert.equal(results[5].error.code,-32602);
  assert.equal(results[6].error.code,-32602);
  assert.equal(results[7].error.code,-32700);
});

test('JSON plan addresses controls by readable label and waits for result', async () => {
  await cli(['new','batch', address]);
  const steps = join(privateHome, 'steps.json');
  writeFileSync(steps, JSON.stringify([
    {action:'open',url:address},
    {action:'fill',target:'收货城市',text:'上海'},
    {action:'click',target:'记住偏好'},
    {action:'wait',text:'上海 · 上午'}
  ]));
  const results = await cli(['run','batch',steps]);
  assert.match(JSON.parse(results.at(-1)).text,/上海 · 上午/);
});

test('navigating, going back, pressing Enter and opening a popup use only the correct tab', async t => {
  const site = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' });
    if (req.url === '/') res.end('<a href="/detail">详情</a> <a target="_blank" href="/detail">另开详情</a>');
    else res.end('<h1>订单详情</h1><a href="/">首页</a>');
  });
  site.listen(0,'127.0.0.1');
  await once(site,'listening');
  t.after(()=>site.close());
  const url = 'http://127.0.0.1:' + site.address().port;
  createSpace('journey',[url]);
  const ctx = await Cabinet.open('journey');
  try {
    const first = await ctx.execute('open',{url});
    const tab = first.tab;
    const detail = await ctx.execute('press',{tab,ref:ref(first,'详情'),key:'Enter'});
    assert.match(detail.text,/订单详情/);
    const home = await ctx.execute('back',{tab});
    assert.match(home.text,/另开详情/);
    await ctx.execute('click',{tab,ref:ref(home,'另开详情')});
    const tabs = await ctx.execute('tabs');
    const popup = tabs.tabs.find(x => x.tab !== tab);
    assert.equal((await ctx.execute('snapshot',{tab:popup.tab})).url,url+'/detail');
  } finally { await ctx.close(); }
});
