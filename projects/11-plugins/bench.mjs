import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pack, unpack, stagePlugin, review } from './release.mjs';
import { checkPlugin, checkMarket } from './check.mjs';

function create(path, description) {
  const name = basename(path);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw Error('新目录名应为短横线连接的小写单词');
  if (!description?.trim() || description.length > 1024) throw Error('请写明技能的用途和触发条件');
  mkdirSync(path);
  mkdirSync(join(path, '.cursor-plugin'));
  mkdirSync(join(path, 'skills', name), { recursive:true });
  const metadata = { name, description, version: '0.1.0' };
  writeFileSync(join(path, '.cursor-plugin/plugin.json'), JSON.stringify(metadata, null, 2) + '\n');
  writeFileSync(join(path, 'skills', name, 'SKILL.md'), [
    '---', 'name: ' + name, 'description: ' + JSON.stringify(description), '---', '',
    '# ' + name, '', description, '',
    '先定位用户指定的输入和期望输出。引用一个实际样本说明判断，再用另一条输入验证结果。', ''
  ].join('\n'));
  return checkPlugin(path);
}

const args = process.argv.slice(2);
const [command, path, description, destination] = args.filter(x => x !== '--json');
let result;
try {
  if (command === 'init' && path) result = create(path, description);
  else if (command === 'check') result = checkPlugin(path ?? '.');
  else if (command === 'market') result = checkMarket(path ?? '.');
  else if (command === 'pack' && description) result = pack(path,description);
  else if (command === 'unpack' && description) result = unpack(path,description);
  else if (command === 'stage' && destination) result = stagePlugin(path,description,destination);
  else if (command === 'review' && description) result = review(path,description);
  else throw Error('用法  node bench.mjs init <新路径> <描述> | check <插件目录> | market <市场目录> | pack <目录> <压缩包> | unpack <压缩包> <目录> | stage <市场> <插件> <新目录> | review <原市场> <新市场> [--json]');
  if (result.errors.length) process.exitCode = 1;
} catch (error) {
  result = { errors: [{ file: path ?? '.', message: error.message }] };
  process.exitCode = 2;
}
if (args.includes('--json')) console.log(JSON.stringify(result, null, 2));
else {
  for (const p of result.plugins ?? [result]) {
    if (p.name) console.log(p.name, '·', p.components.length, '个组件');
    for (const item of p.components ?? []) console.log(' ', item.kind, item.id, '→', item.file);
  }
  for (const { file, message } of result.errors) console.error(file + ' · ' + message);
  if (result.archive) console.log(result.archive, result.files, '个文件', result.bytes, '字节');
  if (result.directory) console.log(result.directory);
  if (result.review) console.log(result.review === 'eligible' ? '符合本地纯远程规则，仍需平台审核' : '需要人工检查');
  else if (!result.errors.length) console.log('检查通过');
}
