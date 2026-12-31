import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Cabinet, createSpace, login } from './browser.mjs';

const commands = {
  open: ['打开授权地址，在新标签页返回可点击控件和内容。', 'url'],
  tabs: ['列出可用标签页。'],
  snapshot: ['读取当前文字和控件。每次读取替换该页的旧控件引用。', 'tab'],
  click: ['点击控件，可触发表单提交。仅执行用户授权的动作。', 'tab', 'ref'],
  fill: ['在普通输入框填入文字。密码等字段需手动处理。', 'tab', 'ref', 'text'],
  select: ['按可见选项名称选择下拉项。', 'tab', 'ref', 'label'],
  press: ['对控件按 Enter、Escape、ArrowUp、ArrowDown、Tab 或 Space。', 'tab', 'ref', 'key'],
  wait: ['等待页面出现指定文字，最多八秒。', 'tab', 'text'],
  screenshot: ['读取当前视口 PNG，遮挡常见输入框和嵌入页面。', 'tab'],
  back: ['返回上一页。', 'tab'],
  close: ['关闭指定标签页。', 'tab']
};
const tools = Object.entries(commands).map(([name, [description, ...keys]]) => ({
  name, description, inputSchema: {
    type: 'object', properties: Object.fromEntries(keys.map(k => [k, { type: 'string' }])),
    required: keys, additionalProperties: false
  }
}));

function validate(name, args) {
  if (!Object.hasOwn(commands, name)) throw Error('不支持的操作');
  const expected = commands[name].slice(1);
  if (!args || expected.some(k => typeof args[k] !== 'string') || Object.keys(args).some(k => !expected.includes(k))) {
    throw Error('需要参数 ' + expected.join(', '));
  }
}

async function run(cabinet, file) {
  const steps = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(steps)) throw Error('步骤文件应为数组');
  let last;
  for (const { action, target, ...params } of steps) {
    if (target) {
      const found = last?.items?.filter(i => i.name === target && i.ref);
      if (found?.length !== 1) throw Error('按名称未找到唯一控件 ' + target);
      params.ref = found[0].ref;
    }
    if (!params.tab && commands[action]?.includes?.('tab')) params.tab = last?.tab;
    validate(action, params);
    last = await cabinet.execute(action, params);
    console.log(JSON.stringify(last));
  }
}

async function serve(cabinet) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
  for await (const line of lines) {
    let req;
    try { req = JSON.parse(line); }
    catch { send(null, { error: { code: -32700, message: 'JSON 解析失败' } }); continue; }
    if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      send(null, { error: { code: -32600, message: '请求格式有误' } });
      continue;
    }
    if (!Object.hasOwn(req, 'id')) continue;
    const { id, method, params } = req;
    if (method === 'initialize') {
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
      send(id, { result: {
        protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
        serverInfo: { name: 'tab-cabinet', version: '1.0.0' }, capabilities: { tools: {} }
      } });
    } else if (method === 'ping') send(id, { result: {} });
    else if (method === 'tools/list') send(id, { result: { tools } });
    else if (method === 'tools/call') {
      const name = params?.name, args = params?.arguments ?? {};
      try { validate(name, args); }
      catch (e) { send(id, { error: { code: -32602, message: e.message } }); continue; }
      try {
        const state = await cabinet.execute(name, args);
        const item = state.image ? { type: 'image', mimeType: 'image/png', data: state.image }
          : { type: 'text', text: JSON.stringify(state) };
        send(id, { result: { content: [item] } });
      } catch (error) {
        const message = error.name === 'TimeoutError' ? '操作超时，请重新读取页面'
          : /^[\u4e00-\u9fff]/.test(error.message) ? error.message : '浏览器操作失败，请重新读取页面';
        send(id, { result: { isError: true, content: [{ type: 'text', text: message }] } });
      }
    } else send(id, { error: { code: -32601, message: '未知方法' } });
  }
}

async function main() {
  const [mode, name, ...args] = process.argv.slice(2);
  if (mode === 'new') {
    createSpace(name, args);
    console.log('已创建独立空间', name);
  } else if (mode === 'login') {
    await login(name, args[0], async () => {
      const prompt = createInterface({ input: process.stdin, output: process.stderr });
      try { await prompt.question('在新窗口手动登录，完成后回到此处按回车关闭窗口。'); }
      finally { prompt.close(); }
    });
  } else if (mode === 'run' || mode === 'mcp') {
    const cabinet = await Cabinet.open(name);
    try {
      if (mode === 'run') await run(cabinet, args[0]);
      else await serve(cabinet);
    } finally { await cabinet.close(); }
  } else throw Error('用法  node cabinet.mjs new <空间> <站点...> | login <空间> <地址> | run <空间> <步骤.json> | mcp <空间>');
}

if (import.meta.main) main().catch(error => { console.error(error.message); process.exitCode = 1; });
