import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkPlugin, checkMarket } from './check.mjs';
import { compare } from './examples/contract-watch/skills/compare-payloads/scripts/diff.mjs';

function root(t) {
  const p = mkdtempSync(join(tmpdir(), 'plugin-fixture-'));
  t.after(() => rmSync(p, { recursive: true }));
  return p;
}

function fixture(t, data) {
  const p = root(t);
  mkdirSync(join(p, '.cursor-plugin'));
  writeFileSync(join(p, '.cursor-plugin/plugin.json'), JSON.stringify(data));
  return p;
}

test('scaffold accepts YAML-sensitive text, emits usable JSON, refuses overwrite', t => {
  const path = join(root(t), 'review-json');
  const args = ['bench.mjs', 'init', path, '比较对象: "id" # demo', '--json'];
  const result = spawnSync(process.execPath, args);
  assert.equal(result.status, 0, result.stdout.toString());
  assert.equal(JSON.parse(result.stdout).components[0].id, 'review-json');
  assert.equal(spawnSync(process.execPath, args).status, 2);
});

test('marketplace resolves sample plugin and three kinds of components', () => {
  const market = checkMarket('examples');
  assert.deepEqual(market.errors, []);
  assert.deepEqual(market.plugins[0].components.map(c => c.kind), ['skills', 'rules', 'commands']);
});

test('checks explicit paths, invalid YAML, hooks, inline MCP, sensitive config without printing values', t => {
  const p = fixture(t, {
    name: 'bad_', version: 'beta', rules: 'house', agents: '../outside',
    hooks: { hooks: { stop: [{}] } },
    mcpServers: { agent: { url:'https://example.com/mcp', headers: { Authorization:'private-example', Key:'${MISSING}' } } }
  });
  mkdirSync(join(p, 'house'));
  writeFileSync(join(p, 'house/a.mdc'), '---\nalwaysApply: "true"\n---\nfoo');
  mkdirSync(join(p, 'rules'));
  writeFileSync(join(p, 'rules/a.mdc'), 'invalid');
  const errors = JSON.stringify(checkPlugin(p).errors);
  for (const label of ['name', '版本', 'alwaysApply', '相对路径', 'stop', 'Authorization', 'MISSING']) assert.match(errors, new RegExp(label));
  assert.doesNotMatch(errors, /private-example|rules\/a/);
});

test('rejects symlink to external data and mismatched skill names', t => {
  const p = fixture(t, { name:'hello', commands:'other' });
  symlinkSync(root(t), join(p,'other'));
  mkdirSync(join(p,'skills/renamed'), { recursive:true });
  writeFileSync(join(p,'skills/renamed/SKILL.md'),'---\nname: previous\ndescription: Inspect stock\n---\nbody');
  const errors = checkPlugin(p).errors;
  assert.equal(errors.length, 2);
  assert.match(errors[0].message, /目录一致/);
  assert.match(errors[1].message, /符号链接/);
});

test('valid inline MCP and file hooks are inspected without running them', t => {
  const p = fixture(t, {
    name:'tools.dev', variables:{ type:'object', properties:{ KEY:{ type:'string' } }, required:['KEY'] },
    mcpServers:[{ mcpServers:{ lookup:{ url:'https://example.org/mcp',headers:{ Authorization:'Bearer ${KEY}' } } } }, 'local.json']
  });
  mkdirSync(join(p,'hooks'));
  writeFileSync(join(p,'hooks/hooks.json'),JSON.stringify({ hooks:{ sessionStart:[{command:'intentionally-missing'}] } }));
  writeFileSync(join(p,'local.json'),JSON.stringify({ run:{ command:'also-missing',args:['hello'] } }));
  const result = checkPlugin(p);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.components.map(c => c.id), ['sessionStart','lookup','run']);
});

test('marketplace catches duplicate identifiers and mismatched plugin entries', t => {
  const p = fixture(t, {name:'actual'});
  writeFileSync(join(p,'SKILL.md'),'---\nname: health\ndescription: Check health\n---\nbody');
  writeFileSync(join(p,'.cursor-plugin/marketplace.json'),JSON.stringify({
    name:'list',owner:{name:'team'},plugins:[{name:'other',source:'.'},{name:'other',source:'.'}]
  }));
  assert.equal(checkMarket(p).errors.length,2);
});

test('JSON comparison merges array schemas, preserves key boundaries and ignores values', () => {
  assert.deepEqual(compare([{id:2},{id:'v'}],[{id:'a'},{id:9}]),[]);
  const changes = compare({'a.b':1,x:null},{a:{b:1},x:0});
  assert.equal(changes.find(x => x.path === '$.x').kind,'type');
  assert.equal(changes.find(x => x.path === '$["a.b"]').kind,'missing');
  assert.equal(changes.find(x => x.path === '$.a.b').kind,'added');
});

test('plugin CLI shows actionable sample paths', () => {
  const root = 'examples/contract-watch/';
  const result = spawnSync(process.execPath, [root+'skills/compare-payloads/scripts/diff.mjs',root+'fixtures/old.json',root+'fixtures/new.json']);
  assert.equal(result.status,1);
  assert.deepEqual(JSON.parse(result.stdout).map(x => x.path),['$.cursor','$.items[].quantity','$.items[].unit']);
});
