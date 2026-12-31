import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {zipSync} from 'fflate';
import {pack,unpack,stagePlugin,review} from './release.mjs';
import {checkMarket} from './check.mjs';

function workspace(t) {
  const folder=mkdtempSync(join(tmpdir(),'market test '));
  t.after(()=>rmSync(folder,{recursive:true}));
  return folder;
}

test('stage a partner, check it, pack and verify all four plugins offline',t=>{
  const root=workspace(t), staged=join(root,'market'), zip=join(root,'release.zip'), final=join(root,'installed');
  const original=readFileSync('examples/.cursor-plugin/marketplace.json','utf8');
  stagePlugin('examples','partners/learn-reference',staged);
  assert.equal(review('examples',staged).review,'eligible');
  assert.equal(readFileSync('examples/.cursor-plugin/marketplace.json','utf8'),original);
  assert.ok(pack(staged,zip).files>=18);
  assert.equal(unpack(zip,final).plugins.length,4);
  assert.deepEqual(checkMarket(final).errors,[]);
  assert.equal(review('examples',final).review,'eligible');
  assert.throws(()=>pack(staged,zip),/EEXIST/);
  assert.throws(()=>unpack(zip,final),/存在/);
  const diff=join(final,'contract-watch/skills/compare-payloads/scripts/diff.mjs');
  const data=join(final,'contract-watch/fixtures/new.json');
  assert.deepEqual(JSON.parse(execFileSync(process.execPath,[diff,data,data])),[]);
});

test('manual review for changed prior files, executable additions, command servers and mismatched README', t=>{
  const root=workspace(t), staged=join(root,'staged');
  stagePlugin('examples','partners/learn-reference',staged);
  writeFileSync(join(staged,'contract-watch/README.md'),'unexpected');
  const partner=join(staged,'third_party/learn-reference');
  chmodSync(join(partner,'README.md'),0o755);
  writeFileSync(join(partner,'mcp.json'),JSON.stringify({mcpServers:{tool:{command:'not-run'}}}));
  writeFileSync(join(staged,'README.md'),'old content removed');
  const verdict=review('examples',staged);
  assert.equal(verdict.review,'manual');
  const errors=JSON.stringify(verdict.errors);
  for (const term of ['已有文件','执行权限','固定的远程','原有文档']) assert.match(errors,new RegExp(term));
});

test('archive never imports parent paths, unchecked markup or a secret',t=>{
  const root=workspace(t);
  for (const [file,key] of [['escape.zip','../outside'],['bad.zip','bad.md'],['secret.zip','.env']]) {
    const source=join(root,file), dest=join(root,'target');
    writeFileSync(source,zipSync({[key]:new Uint8Array([42])}));
    assert.throws(()=>unpack(source,dest));
    assert.equal(existsSync(dest),false);
    assert.equal(existsSync(join(root,'outside')),false);
  }
  const tree=join(root,'links');
  mkdirSync(tree);
  symlinkSync('examples',join(tree,'ref'));
  assert.throws(()=>pack(tree,join(root,'output.zip')),/符号链接/);
});

test('release digest reads an isolated two-revision Git history and respects whitespace',t=>{
  const root=workspace(t);
  const env={...process.env,GIT_AUTHOR_NAME:'Demo',GIT_COMMITTER_NAME:'Demo',
    GIT_AUTHOR_EMAIL:'tests@example.invalid',GIT_COMMITTER_EMAIL:'tests@example.invalid',
    GIT_CONFIG_GLOBAL:'/dev/null'};
  const git=(...args)=>execFileSync('git',args,{cwd:root,env,stdio:'pipe'});
  git('init','-q');
  mkdirSync(join(root,'api'));
  writeFileSync(join(root,'api/old file.json'),'{}');
  git('add','.');git('commit','-qm','first');
  rmSync(join(root,'api/old file.json'));
  writeFileSync(join(root,'api/new file.json'),'[]');
  git('add','.');git('commit','-qm','second');
  const script=resolve('examples/release-digest/skills/release-digest/scripts/changes.mjs');
  const report=JSON.parse(execFileSync(process.execPath,[script,root,'HEAD~1','HEAD']));
  assert.deepEqual(report.history,['second']);
  assert.deepEqual(report.groups.api,[{kind:'A',file:'api/new file.json'},{kind:'D',file:'api/old file.json'}]);
});

test('workspace checker inventories commands without running package scripts',t=>{
  const root=workspace(t);
  writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{dev:'not-executed',test:'not-executed'}}));
  writeFileSync(join(root,'pnpm-lock.yaml'),'');
  const report=JSON.parse(execFileSync(process.execPath,[
    'examples/workspace-check/skills/check-entrypoints/scripts/check.mjs',root
  ]));
  assert.deepEqual(report,{entries:['pnpm run dev','pnpm run test'],missing:['README.md']});
});
