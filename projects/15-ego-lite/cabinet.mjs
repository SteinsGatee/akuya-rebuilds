import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Cabinet, createSpace, login } from './browser.mjs';

import { tools, validate, steps } from './actions.mjs';

async function run(cabinet, file, visible) {
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  const prompt = visible && createInterface({input:process.stdin,output:process.stderr});
  const manual = visible && (async (index, action) => {
    const answer = await prompt.question('第 ' + index + ' 步 ' + action + '，回车继续或 q 停止。');
    if (answer.trim().toLowerCase()==='q') throw Error('已手动停止');
  });
  try { await steps(cabinet,plan,result=>console.log(JSON.stringify(result)),manual); }
  finally { if (prompt) prompt.close(); }
}

async function parallel(path) {
  const tasks = JSON.parse(readFileSync(path,'utf8'));
  if (!Array.isArray(tasks) || !tasks.length || new Set(tasks.map(t=>t.space)).size !== tasks.length) {
    throw Error('每项任务需要不同的独立空间');
  }
  const results = await Promise.allSettled(tasks.map(async task=>{
    const cabinet = await Cabinet.open(task.space);
    try { return await steps(cabinet,task.steps); }
    finally { await cabinet.close(); }
  }));
  for (const [i,result] of results.entries()) {
    if (result.status === 'rejected') process.exitCode = 1;
    console.log(JSON.stringify({space:tasks[i].space, result:result.value, error:result.reason?.message}));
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
        const state = name === 'run_steps' ? await steps(cabinet,args.steps) : await cabinet.execute(name, args);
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
  } else if (mode === 'parallel') {
    await parallel(name);
  } else if (['run','watch','mcp'].includes(mode)) {
    const cabinet = await Cabinet.open(name, mode === 'watch');
    try {
      if (mode !== 'mcp') await run(cabinet, args[0], mode === 'watch');
      else await serve(cabinet);
    } finally { await cabinet.close(); }
  } else throw Error('用法  node cabinet.mjs new <空间> <站点...> | login <空间> <地址> | run/watch <空间> <步骤.json> | parallel <多空间.json> | mcp <空间>');
}

if (import.meta.main) main().catch(error => { console.error(error.message); process.exitCode = 1; });
