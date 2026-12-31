import { readFileSync, readdirSync, realpathSync, existsSync, statSync } from 'node:fs';
import { resolve, relative, basename, dirname, join, isAbsolute, sep } from 'node:path';
import { parse } from 'yaml';

const text = value => typeof value === 'string' && !!value.trim();
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const values = value => Array.isArray(value) ? value : [value];
const validSkill = value => text(value) && value.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);
const validName = value => text(value) && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(value);

function inside(root, value) {
  const rel = relative(root, value);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function local(root, path) {
  if (!text(path) || isAbsolute(path) || !inside(root, resolve(root, path))) throw Error('需要插件目录内的相对路径');
  const file = realpathSync(resolve(root, path));
  if (!inside(root, file)) throw Error('符号链接指向了目录之外');
  return file;
}

function manifest(report, file) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (!object(data)) throw Error('清单应为 JSON 对象');
  if (!validName(data.name)) report('name 应为小写字母、数字、连字符或点，首尾用字母或数字');
  if (data.description !== undefined && !text(data.description)) report('description 不能为空');
  if (data.author !== undefined && !text(data.author?.name)) report('author.name 不能为空');
  if (data.keywords !== undefined && !(Array.isArray(data.keywords) && data.keywords.every(text))) report('keywords 应为字符串数组');
  if (data.version !== undefined && (!text(data.version) ||
      !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(data.version))) report('版本应形如 1.2.0');
  return data;
}

function metadata(file, kind, rootSkill) {
  const md = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(md);
  if (!md.slice(front?.[0].length ?? 0).trim()) throw Error('缺少正文');
  if (!front && kind === 'commands') return basename(file).replace(/\.[^.]+$/, '');
  if (!front) throw Error('缺少 YAML 头部');
  const data = parse(front[1], { maxAliasCount: 0, prettyErrors: false });
  if (!object(data)) throw Error('头部应为 YAML 对象');
  if (kind === 'rules') {
    if ('alwaysApply' in data && typeof data.alwaysApply !== 'boolean') throw Error('alwaysApply 应为布尔值');
    if ('globs' in data && !values(data.globs).every(text)) throw Error('globs 应为路径模式');
  } else if (kind !== 'commands') {
    if (!text(data.description) || data.description.length > 1024) throw Error('description 应为 1 到 1024 个字符');
    if (!validSkill(data.name)) throw Error('name 应为 1 到 64 个字符的小写短横线名称');
    if (kind === 'skills' && !rootSkill && data.name !== basename(dirname(file))) throw Error('技能名必须和所在目录一致');
  }
  return data.name || basename(file).replace(/\.[^.]+$/, '');
}

function members(root, path, kind) {
  const file = local(root, path);
  if (statSync(file).isFile()) {
    if (kind === 'skills' && basename(file) !== 'SKILL.md') throw Error('技能入口文件应为 SKILL.md');
    return [relative(root, file)];
  }
  if (kind === 'skills' && existsSync(join(file, 'SKILL.md'))) return [join(path, 'SKILL.md')];
  const files = [];
  for (const entry of readdirSync(file, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const subpath = join(path, entry.name);
    if (entry.isSymbolicLink()) throw Error(subpath + ' 需要真实文件或目录');
    if (kind === 'skills') {
      if (entry.isDirectory()) files.push(join(subpath, 'SKILL.md'));
    } else if (entry.isDirectory()) files.push(...members(root, subpath, kind));
    else if (/\.(md|mdc|markdown)$/.test(subpath) || (kind === 'commands' && subpath.endsWith('.txt'))) files.push(subpath);
  }
  return files;
}

function serverNames(config, variables, report) {
  const servers = config.mcpServers ?? config;
  if (!object(servers)) throw Error('mcpServers 需要服务器映射表');
  for (const [id, details] of Object.entries(servers)) {
    if (!object(details) || text(details.command) === text(details.url)) {
      report(id + ' 应提供 command 或 url 其中一项');
      continue;
    }
    if (details.url && !/^https?:\/\//.test(details.url)) report(id + ' 需要 HTTP(S) 地址');
    if (details.args && (!Array.isArray(details.args) || !details.args.every(x => typeof x === 'string'))) report(id + ' 的 args 应为字符串数组');
    for (const field of ['headers', 'env']) {
      if (!(field in details)) continue;
      if (!object(details[field])) { report(id + ' 的 ' + field + ' 应为对象'); continue; }
      for (const [k, v] of Object.entries(details[field])) {
        if (!text(v)) { report(id + ' 的 ' + k + ' 应为字符串'); continue; }
        if (/auth|password|api[-_]?key|secret|token/i.test(k) && !/\$\{[^}]+\}/.test(v)) report(id + ' 的 ' + k + ' 应使用变量，移除明文值');
        for (const [, name] of v.matchAll(/\$\{([A-Za-z0-9_]+)\}/g)) {
          if (!['CURSOR_PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT'].includes(name) && !Object.hasOwn(variables, name)) report(id + ' 引用了未声明变量 ' + name);
        }
      }
    }
  }
  return Object.keys(servers);
}

export function checkPlugin(path, overrides = {}) {
  const root = realpathSync(path);
  const result = { name: '', components: [], errors: [] };
  const registered = new Set();
  const report = file => message => result.errors.push({ file, message });
  const attempt = (file, action) => {
    try { action(report(file)); }
    catch (error) { report(file)(error.code === 'ENOENT' ? '找不到文件或目录' : error.message); }
  };
  const add = (kind, id, file) => {
    const key = kind + '/' + id;
    if (registered.has(key)) report(file)('组件名重复 ' + key);
    else {
      registered.add(key);
      result.components.push({ kind, id, file });
    }
  };

  const entry = '.cursor-plugin/plugin.json';
  let data;
  attempt(entry, warn => {
    const parsed = existsSync(join(root, entry)) || !overrides.name ? manifest(warn, local(root, entry)) : {};
    data = { ...overrides, ...parsed };
    result.name = data.name;
    if (overrides.name && data.name !== overrides.name) warn('清单名称与市场条目不一致');
    if (data.logo && !/^https?:\/\//.test(data.logo)) local(root, data.logo);
    if (data.variables && (data.variables.type !== 'object' || !object(data.variables.properties))) warn('variables 需要 type 为 object 和 properties');
    else if (data.variables?.required && (!Array.isArray(data.variables.required) ||
      !data.variables.required.every(id => Object.hasOwn(data.variables.properties, id)))) warn('variables.required 含未声明的变量');
  });
  if (!data) return result;

  for (const kind of ['skills', 'rules', 'commands', 'agents']) {
    let paths = data[kind];
    if (paths === undefined && existsSync(join(root, kind))) paths = kind;
    if (paths === undefined && kind === 'skills' && existsSync(join(root, 'SKILL.md'))) paths = 'SKILL.md';
    if (paths === undefined) continue;
    for (const sub of values(paths)) attempt(text(sub) ? sub : entry, warn => {
      const files = members(root, sub, kind);
      if (!files.length) warn('目录中没有可用的 ' + kind);
      for (const file of files) attempt(file, () => {
        const id = metadata(local(root, file), kind, file === 'SKILL.md');
        add(kind, id, file);
      });
    });
  }
  for (const [kind, fallback] of [['hooks','hooks/hooks.json'], ['mcpServers','mcp.json']]) {
    const refs = data[kind] ?? (existsSync(join(root, fallback)) ? fallback : []);
    for (const ref of values(refs)) {
      const file = text(ref) ? ref : entry;
      attempt(file, warn => {
        const config = text(ref) ? JSON.parse(readFileSync(local(root, ref), 'utf8')) : ref;
        if (!object(config)) throw Error(kind + ' 应为文件路径或对象');
        if (kind === 'mcpServers') {
          for (const name of serverNames(config, data.variables?.properties ?? {}, warn)) add(kind, name, file);
        } else {
          if (!object(config.hooks)) throw Error('需要 hooks 事件映射');
          for (const [event, hooks] of Object.entries(config.hooks)) {
            if (!Array.isArray(hooks) || !hooks.length || hooks.some(h => !text(h?.command))) warn(event + ' 缺少命令数组');
            else add(kind, event, file);
          }
        }
      });
    }
  }
  if (!result.components.length && !result.errors.length) report(entry)('没有可用的插件组件');
  return result;
}

export function checkMarket(path) {
  const root = realpathSync(path), file = '.cursor-plugin/marketplace.json';
  const data = JSON.parse(readFileSync(local(root, file), 'utf8'));
  const errors = [], plugins = [], seen = new Set();
  const warn = message => errors.push({ file, message });
  if (!validName(data?.name) || !text(data.owner?.name)) warn('市场需要有效的 name 与 owner.name');
  if (!Array.isArray(data?.plugins) || !data.plugins.length) warn('缺少 plugins 列表');
  else for (const item of data.plugins) {
    if (!validName(item?.name) || seen.has(item.name)) {
      warn('插件标识无效或重复 ' + item?.name);
      continue;
    }
    seen.add(item.name);
    try {
      const src = item.source?.path ?? item.source;
      if (!text(src) || isAbsolute(src)) throw Error('source 应为本地相对路径');
      const path = join(data.metadata?.pluginRoot ?? '.', src);
      const plugin = checkPlugin(local(root, path), item);
      plugins.push(plugin);
      for (const { file, message } of plugin.errors) errors.push({ file: join(path, file), message });
    } catch (e) { warn(item.name + ' · ' + e.message); }
  }
  return { name: data?.name, plugins, errors };
}
