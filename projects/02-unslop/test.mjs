import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit } from './skills/ui-redline/scripts/redline.mjs';

test('computed fixes reflow the phone, repair text contrast and preserve the original', async t => {
  const out = await mkdtemp(join(tmpdir(), 'ui-redline-'));
  t.after(() => rm(out, { recursive: true }));
  const src = 'examples/receipt.html';
  const original = await readFile(src, 'utf8');
  const [desktop, phone] = await audit(src, out);
  assert.ok(phone.before.width > 390);
  assert.equal(phone.after.width, 390);
  assert.deepEqual(new Set(phone.before.issues.map(x => x.type)), new Set(['contrast','type','target','overflow']));
  assert.equal(desktop.before.issues.some(x => x.type === 'overflow'), false);
  assert.deepEqual(phone.after.issues, []);
  assert.deepEqual(desktop.after.issues, []);
  assert.equal(await readFile(src, 'utf8'), original);
  for (const v of [desktop, phone]) {
    const before = await readFile(join(out, v.name + '-before.png'));
    const after = await readFile(join(out, v.name + '-after.png'));
    assert.equal(after.subarray(1,4).toString(), 'PNG');
    assert.notDeepEqual(before, after);
  }
  assert.match(await readFile(join(out, 'candidate.css'), 'utf8'), /#note\\:delivery/);
  assert.match(await readFile(join(out, 'report.md'), 'utf8'), /已消除/);
});

test('retains manual structure findings and leaves unknown backgrounds alone', async t => {
  const out = await mkdtemp(join(tmpdir(), 'ui-redline-'));
  t.after(() => rm(out, { recursive: true }));
  const source = join(out, 'index.html');
  await writeFile(source, '<meta charset=utf-8><h2>Heading</h2><button></button><p style="color:white;background:linear-gradient(#fff,#aaa)">stripe</p><div style="color:#444;background:#333">dark</div>');
  const [result] = await audit(source, out);
  assert.equal(result.before.uncertain, 1);
  assert.deepEqual(result.after.issues.map(x => x.type), ['outline', 'name']);
  assert.ok(result.before.issues.find(x => x.type === 'contrast'));
});

test('replays a local candidate from disk and renders a short square, silent story', async t=>{
  const out = await mkdtemp(join(tmpdir(),'redline-story-'));
  t.after(()=>rm(out,{recursive:true}));
  const {execFileSync} = await import('node:child_process');
  const source = join(out,'draft.html'), copy = join(out,'preview.html');
  const content = await readFile('examples/receipt.html','utf8');
  await writeFile(source,content);
  await audit(source,join(out,'first'),{story:true,copy});
  assert.equal(await readFile(source,'utf8'),content);
  const preview = await readFile(copy,'utf8');
  assert.match(preview,/data-ui-redline/);
  assert.match(preview,/window\.print\(\)/);
  const checked = await audit(copy,join(out,'second'));
  assert.ok(checked.every(r=>!r.before.issues.length));
  const changes = JSON.parse(await readFile(join(out,'first/passes.json'),'utf8'));
  assert.ok(changes.length >= 5);
  assert.equal(changes.at(-1).count,0);
  assert.match(await readFile(join(out,'first/direction.md'),'utf8'),/打印清单/);
  const {streams} = JSON.parse(execFileSync('ffprobe',[
    '-loglevel','error','-show_entries','stream=codec_name,width,height,duration',
    '-of','json',join(out,'first/story.mp4')
  ]));
  assert.equal(streams.length,1);
  assert.equal(streams[0].codec_name,'h264');
  assert.equal(streams[0].width,streams[0].height);
  assert.equal(Number(streams[0].duration),changes.length);
  assert.ok(Number(streams[0].duration)<10);
});

test('component scope, repeated siblings and reduced motion use targeted rules only', async t=>{
  const out = await mkdtemp(join(tmpdir(),'redline-region-'));
  t.after(()=>rm(out,{recursive:true}));
  const source=join(out,'screen.html');
  await writeFile(source,`<!doctype html><meta charset="utf-8"><style>
    .item{padding:12px;border-radius:5px}
    .item:last-child{padding:28px;border-radius:20px}
    @keyframes breathe {to{transform:translateY(2px)}}
    #pulse{animation:breathe 3s infinite}button{min-height:44px;min-width:52px}
    </style><p id="outside" style="color:#ddd">外侧内容</p>
    <main id="checkout"><h1>发票清单</h1>
    <button id="pulse">了解更多</button>
    <div><div class="item">甲</div><div class="item">乙</div><div class="item">丙</div></div></main>`);
  const [frame]=await audit(source,out,{selector:'#checkout'});
  const rules = new Set(frame.before.issues.map(i=>i.type));
  assert.deepEqual(rules,new Set(['motion','copy','rhythm-padding','rhythm-border-radius']));
  assert.deepEqual(frame.after.issues.map(x=>x.type),['copy']);
  const css = await readFile(join(out,'candidate.css'),'utf8');
  assert.match(css,/prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css,/outside/);
  assert.match(css,/padding: 12px/);
  await assert.rejects(audit(source,out,{selector:'.item'}),/唯一元素/);
  await assert.rejects(audit(source,out,{copy:source}),/EEXIST/);
});
