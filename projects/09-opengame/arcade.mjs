#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { brief, preset, modes, limits, themes, validate } from './design.js'
import { combine, generate } from './agent.mjs'
import { playable } from './portable.js'
import * as files from './projects.mjs'
import { library } from './catalog.js'
import { simulate } from './simulation.js'
const project = { type: 'string' }
const revision = { type: 'integer', minimum: 1 }

const engine = await readFile(new URL('./engine.js', import.meta.url), 'utf8')
const load = async (path) => JSON.parse(await readFile(path, 'utf8'))
const tools = [
  ['arcade_catalog', '查看游戏模板、配色和字段范围', {}],
  ['arcade_draft', '根据一条中文或英文规则建议生成可继续修改的游戏配置', { instruction: { type: 'string' } }],
  [
    'arcade_merge',
    '检查并合并多个设计者对同一份作品提出的 JSON 改动',
    { spec: { type: 'object' }, patches: { type: 'array', items: { type: 'object' } } },
  ],
  ['arcade_export', '用已检查的 JSON 生成无需联网的单文件 HTML 源码', { spec: { type: 'object' } }],
  ['arcade_edition', '读取关卡库中的指定开局', { id: { type: 'string' } }],
  ['arcade_simulate', '对比完整操作、漏按一半和静置三条路线', { spec: { type: 'object' } }],
  ['arcade_projects', '列出本机工作目录中的项目', {}],
  ['arcade_create', '新建项目与初始版本', { project, spec: { type: 'object' } }],
  ['arcade_open', '读取当前配置、版本及待合并提案', { project }],
  [
    'arcade_propose',
    '提交基于当前版本的独立提案',
    { project, revision, author: { type: 'string' }, patch: { type: 'object' } },
  ],
  [
    'arcade_review',
    '合并选中的提案并建立新版本',
    { project, authors: { type: 'array', items: { type: 'string' } } },
  ],
  ['arcade_restore', '从历史版本创建新版本', { project, revision }],
  ['arcade_verify', '在离线浏览器中验证游戏并截图', { project }],
  ['arcade_package', '验证后生成本地 ZIP 发布包', { project }],
  ['arcade_trailer', '录制试玩预告并加入本地发布包', { project }],
].map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
}))

async function call(name, args) {
  switch (name) {
    case 'arcade_edition': {
      const entry = library().find((item) => item.id === args.id)
      if (!entry) throw new Error('未知开局编号')
      return entry.spec
    }
    case 'arcade_simulate':
      return simulate(args.spec)
    case 'arcade_projects':
      return files.projects()
    case 'arcade_create':
      return files.create(args.project, args.spec)
    case 'arcade_open':
      return files.open(args.project)
    case 'arcade_propose':
      return files.propose(args.project, args.revision, args.author, args.patch)
    case 'arcade_review':
      return files.review(args.project, args.authors)
    case 'arcade_restore':
      return files.restore(args.project, args.revision)
    case 'arcade_verify':
      return files.produce(args.project)
    case 'arcade_package':
      return files.produce(args.project, { release: true })
    case 'arcade_trailer':
      return files.produce(args.project, { release: true, trailer: true })
    case 'arcade_catalog':
      return {
        modes,
        themes,
        limits,
        editions: library().map(({ id, title }) => ({ id, title })),
        example: preset(),
      }
    case 'arcade_draft':
      return brief(args.instruction)
    case 'arcade_merge':
      return combine(args.spec, args.patches)
    case 'arcade_export':
      return playable(args.spec, engine)
    default:
      throw new Error('未知工具 ' + name)
  }
}
async function reply(request) {
  if (request === null || typeof request !== 'object' || request.jsonrpc !== '2.0')
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }
  const { id, method, params } = request
  if (id === undefined) return
  const envelope = { jsonrpc: '2.0', id }
  if (method === 'initialize')
    return {
      ...envelope,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'lode-arcade', version: '1.0.0' },
      },
    }
  if (method === 'ping') return { ...envelope, result: {} }
  if (method === 'tools/list') return { ...envelope, result: { tools } }
  if (method === 'tools/call') {
    try {
      const value = await call(params.name, params.arguments || {})
      return {
        ...envelope,
        result: {
          content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
        },
      }
    } catch (e) {
      return { ...envelope, result: { isError: true, content: [{ type: 'text', text: e.message }] } }
    }
  }
  return { ...envelope, error: { code: -32601, message: 'Method not found' } }
}
async function mcp() {
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    try {
      const response = await reply(JSON.parse(line))
      if (response) console.log(JSON.stringify(response))
    } catch {
      console.log(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }),
      )
    }
  }
}
const [command, first, second, ...others] = process.argv.slice(2)
async function cli() {
  if (command === 'mcp') return mcp()
  if (command === 'list') return console.log(JSON.stringify(await call('arcade_catalog'), null, 2))
  if (command === 'export' && first && second) {
    const html = playable(await load(first), engine)
    return writeFile(second, html, { flag: 'wx' })
  }
  let result
  if (command === 'catalog')
    result = library()
      .filter((x) => !first || (x.id + x.title + x.description + modes[x.spec.mode].name).includes(first))
      .map(({ id, title, description }) => ({ id, title, description }))
  else if (command === 'edition' && first) result = await call('arcade_edition', { id: first })
  else if (command === 'simulate' && first)
    result = simulate(await load(first), second ? await load(second) : undefined)
  else if (command === 'projects') result = await files.projects()
  else if (command === 'create' && first && second)
    result = await files.create(first, second.endsWith('.json') ? await load(second) : second)
  else if (command === 'open' && first) result = await files.open(first)
  else if (command === 'propose' && first && second && others.length === 2)
    result = await files.propose(first, Number(second), others[0], await load(others[1]))
  else if (command === 'review' && first && second) result = await files.review(first, [second, ...others])
  else if (command === 'restore' && first && second) result = await files.restore(first, Number(second))
  else if (['verify', 'package', 'trailer'].includes(command) && first)
    result = await files.produce(first, {
      release: command !== 'verify',
      trailer: command === 'trailer',
      events: second ? await load(second) : undefined,
    })
  else if (command === 'new' && first) result = brief(first)
  else if (command === 'edit' && first && second) result = brief(second, validate(await load(first)))
  else if (command === 'model' && first)
    result = await generate(second ? await load(second) : preset(), first)
  else if (command === 'merge' && first && second)
    result = combine(await load(first), await Promise.all([second, ...others].map(load)))
  else
    throw new Error(
      '用法见 README。可用命令 list、catalog、edition、new、edit、model、merge、export、mcp、projects、create、open、propose、review、restore、simulate、verify、package、trailer。',
    )
  console.log(JSON.stringify(result, null, 2))
}
try {
  await cli()
} catch (e) {
  console.error(e.code === 'EEXIST' ? '文件已存在，请换一个导出路径。' : e.message)
  process.exitCode = 1
}
