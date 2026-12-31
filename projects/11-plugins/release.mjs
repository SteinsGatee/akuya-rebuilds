import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { zipSync, unzipSync } from 'fflate';
import { checkMarket, checkPlugin } from './check.mjs';

const marketFile = '.cursor-plugin/marketplace.json';
const pluginFile = '.cursor-plugin/plugin.json';
const fileLimit = 64 * 1024 * 1024;
const rootSkip = new Set(['.git','node_modules','.DS_Store','__pycache__']);
const read = (dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));

function checkEntry(name) {
  const pieces = name.split('/');
  if (pieces.some(x=>!x || x==='.' || x==='..' || x.includes('\\') || x.includes(':') || x.includes('\0'))) {
    throw Error('插件文件路径必须是普通相对路径');
  }
  if (pieces.some(x=>/^\.env(?:$|\.)|\.pem$|\.key$|\.p12$|^\.npmrc$|^\.git$/i.test(x))) {
    throw Error('发布目录含有本地配置或密钥文件 ' + name);
  }
}

function files(dir, prefix = '', entries = new Map()) {
  for (const item of readdirSync(join(dir,prefix),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    if (rootSkip.has(item.name)) continue;
    const name = prefix + item.name;
    checkEntry(name);
    if (item.isDirectory()) files(dir,name+'/',entries);
    else if (item.isFile()) {
      const path = join(dir,name), meta = lstatSync(path);
      if (meta.size>fileLimit) throw Error('单文件超过 64 MiB ' + name);
      entries.set(name,{ data:readFileSync(path), executable:(meta.mode & 0o111)!==0 });
    } else throw Error('不可发布符号链接或特殊文件 ' + name);
  }
  return entries;
}

function validated(dir) {
  const result = existsSync(join(dir,marketFile)) ? checkMarket(dir) : checkPlugin(dir);
  if (result.errors.length) throw Error(result.errors.map(x=>x.file+' · '+x.message).join('\n'));
  return result;
}

function newTree(destination, populate) {
  const root = resolve(destination);
  if (existsSync(root)) throw Error('输出目录已存在');
  const stage = mkdtempSync(join(dirname(root),'.plugin-stage-'));
  try {
    populate(stage);
    const result = validated(stage);
    renameSync(stage,root);
    return {...result, directory:root};
  } finally {
    rmSync(stage,{recursive:true,force:true});
  }
}

function writeEntry(root, path, data, executable=false) {
  checkEntry(path);
  const file = join(root,path);
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,data,{flag:'wx',mode:executable ? 0o755 : 0o644});
}

export function pack(dir, output) {
  const items = files(dir);
  const result = validated(dir);
  const archive = Object.create(null);
  let size = 0;
  for (const [path,item] of items) {
    if ((size+=item.data.length)>fileLimit) throw Error('发布目录总大小超过 64 MiB');
    archive[path] = [item.data,{os:3,attrs:(item.executable ? 0o100755 : 0o100644)<<16}];
  }
  const bytes = zipSync(archive,{level:6,mtime:new Date(2026,0,1)});
  writeFileSync(output,bytes,{flag:'wx'});
  return {...result,archive:output,files:items.size,bytes:bytes.length};
}

export function unpack(zip, output) {
  const seen = new Set();
  let size = 0;
  const entries = unzipSync(readFileSync(zip), {filter(file) {
    if (file.name.endsWith('/')) return false;
    checkEntry(file.name);
    if (seen.has(file.name)) throw Error('压缩包路径重复');
    if ((size+=file.originalSize)>fileLimit) throw Error('解包后超过 64 MiB');
    seen.add(file.name);
    return true;
  }});
  return newTree(output,stage=>{
    // Never restore symlinks or executable bits from an imported archive.
    for (const [path,data] of Object.entries(entries)) writeEntry(stage,path,data);
  });
}

export function stagePlugin(base, plugin, destination) {
  const before = files(base), extra = files(plugin);
  const original = checkMarket(base), next = checkPlugin(plugin);
  if (original.errors.length || next.errors.length) throw Error('请先修复输入市场和插件的校验错误');
  const pluginData = read(plugin,pluginFile);
  const {name,description} = pluginData;
  if (original.plugins.some(p=>p.name===name)) throw Error('市场中已有同名插件');
  if (!description?.trim() || /[\n\r|]/.test(description)) throw Error('插件描述需要一行可用的表格文字');
  const info = read(base,marketFile), source = 'third_party/'+name;
  if (info.metadata?.pluginRoot) throw Error('新条目暂存要求市场根目录使用直接相对路径');
  info.plugins.push({name,description,source});
  const table = before.get('README.md')?.data.toString('utf8') ?? '# '+info.name+'\n\n| 插件 | 说明 |\n| --- | --- |\n';
  const added = '| ['+name+']('+source+') | '+description+' |';
  return newTree(destination,stage=>{
    for (const [file,item] of before) {
      if (!['README.md',marketFile].includes(file)) writeEntry(stage,file,item.data,item.executable);
    }
    for (const [file,item] of extra) writeEntry(stage,source+'/'+file,item.data,item.executable);
    writeEntry(stage,marketFile,JSON.stringify(info,null,2)+'\n');
    writeEntry(stage,'README.md',table.trimEnd()+'\n'+added+'\n');
  });
}

function remoteOnly(file, doc, warn) {
  const servers = doc?.mcpServers ?? doc;
  if (!servers || typeof servers!=='object' || !Object.keys(servers).length) return warn(file,'MCP 配置为空');
  for (const spec of Object.values(servers)) {
    if (!spec || typeof spec.url!=='string' || Object.keys(spec).some(k=>!['url','type'].includes(k))) {
      warn(file,'只允许固定的远程 MCP 地址，其他配置需人工检查');
      continue;
    }
    try {
      const url = new URL(spec.url);
      if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
          /[{}$]/.test(spec.url) || (spec.type && !['http','streamable-http','sse'].includes(spec.type))) throw Error();
    } catch {warn(file,'MCP URL 需要固定的 HTTPS 地址');}
  }
}

export function review(base, head) {
  const before = files(base), after = files(head);
  const oldMarket=read(base,marketFile), proposed=read(head,marketFile);
  const {errors,plugins}=checkMarket(head);
  const warn = (file,message)=>errors.push({file,message});
  const {plugins:oldEntries,...a}=oldMarket, {plugins:nextEntries,...b}=proposed;
  const added = nextEntries.filter(item=>!oldEntries.some(old=>old.name===item.name));
  const unchanged = nextEntries.filter(item=>!added.includes(item));
  if (!isDeepStrictEqual(a,b) || !isDeepStrictEqual(oldEntries,unchanged) || added.length!==1) {
    warn(marketFile,'仅允许增加一条新的市场记录');
    return {plugins, errors, review:'manual'};
  }
  const entry = added[0], dir = 'third_party/'+entry.name+'/';
  if (entry.source!==dir.slice(0,-1) || before.has(dir+pluginFile)) warn(marketFile,'新插件应独占一个全新的 third_party 子目录');
  for (const key of Object.keys(entry)) {
    if (!['name','source','description','version','author','homepage','repository','category','keywords','logo','tags','license'].includes(key))
      warn(marketFile,'额外的市场清单字段需要人工检查');
  }
  for (const [name,previous] of before) {
    if ([marketFile,'README.md'].includes(name)) continue;
    const file=after.get(name);
    if (!file || !file.data.equals(previous.data) || file.executable!==previous.executable || name.startsWith(dir)) {
      warn(name,'已有文件被改动或新插件目录已存在');
    }
  }
  for (const [name,item] of after) {
    if (before.has(name) || [marketFile,'README.md'].includes(name)) continue;
    const rel=name.slice(dir.length);
    if (!name.startsWith(dir) || item.executable ||
        (![pluginFile,'mcp.json','README.md','CHANGELOG.md','LICENSE'].includes(rel) &&
          !/^assets\/[\w-]+\.(?:png|webp|jpg|jpeg|gif)$/i.test(rel))) {
      warn(name,'新增文件超出纯远程插件范围或带执行权限');
    }
  }
  const manifest = after.get(dir+pluginFile);
  if (!manifest) warn(dir+pluginFile,'缺少插件清单');
  else {
    const plugin=JSON.parse(manifest.data.toString());
    if (plugin.name!==entry.name || plugin.description!==entry.description) warn(dir+pluginFile,'名称或描述与市场记录不一致');
    if (['commands','rules','skills','agents','hooks','variables','mcpServers'].some(k=>k in plugin))
      warn(dir+pluginFile,'包含执行组件、变量或内联服务，需人工检查');
  }
  const mcp=after.get(dir+'mcp.json');
  if (!mcp) warn(dir+'mcp.json','缺少固定远程服务');
  else remoteOnly(dir+'mcp.json',JSON.parse(mcp.data.toString()),warn);
  const original=(before.get('README.md')?.data.toString()??'').trimEnd().split('\n');
  const lines=(after.get('README.md')?.data.toString()??'').trimEnd().split('\n');
  const rows=lines.filter(line=>!original.includes(line));
  if (rows.length!==1 || !isDeepStrictEqual(lines.filter(line=>original.includes(line)),original) ||
      !rows[0].includes('['+entry.name+']('+entry.source+')') ||
      rows[0].split('|').at(-2)?.trim()!==entry.description) warn('README.md','原有文档应保留，新增行及描述须匹配市场记录');
  return {plugins,errors,review:errors.length?'manual':'eligible',candidate:entry.name};
}
