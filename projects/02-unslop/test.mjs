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
