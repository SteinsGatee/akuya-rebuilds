#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { brief, preset, modes, limits, themes, validate } from './design.js'
import { combine, generate } from './agent.mjs'
import { playable } from './portable.js'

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
].map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
}))

function call(name, args) {
  switch (name) {
    case 'arcade_catalog':
      return { modes, themes, limits, example: preset() }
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
function reply(request) {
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
      const value = call(params.name, params.arguments || {})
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
      const response = reply(JSON.parse(line))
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
  if (command === 'list') return console.log(JSON.stringify(call('arcade_catalog'), null, 2))
  if (command === 'export' && first && second) {
    const html = playable(await load(first), engine)
    return writeFile(second, html, { flag: 'wx' })
  }
  let result
  if (command === 'new' && first) result = brief(first)
  else if (command === 'edit' && first && second) result = brief(second, validate(await load(first)))
  else if (command === 'model' && first)
    result = await generate(second ? await load(second) : preset(), first)
  else if (command === 'merge' && first && second)
    result = combine(await load(first), await Promise.all([second, ...others].map(load)))
  else throw new Error('用法见 README。可用命令 list、new、edit、model、merge、export、mcp。')
  console.log(JSON.stringify(result, null, 2))
}
try {
  await cli()
} catch (e) {
  console.error(e.code === 'EEXIST' ? '文件已存在，请换一个导出路径。' : e.message)
  process.exitCode = 1
}
