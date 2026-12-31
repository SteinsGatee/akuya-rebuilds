import { mkdir, readFile, writeFile, readdir, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { brief, validate } from './design.js'
import { combine } from './agent.mjs'
import { playable } from './portable.js'

const home = resolve(process.env.ARCADE_HOME || 'arcade-work')
const engine = await readFile(new URL('./engine.js', import.meta.url), 'utf8')
const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
const write = (file, data, exclusive = false) =>
  writeFile(file, JSON.stringify(data, null, 2) + '\n', { flag: exclusive ? 'wx' : 'w' })
function id(name) {
  if (typeof name !== 'string' || !/^[\p{L}\d_-]{1,50}$/u.test(name))
    throw new Error('名称限字母、中文、数字、连字符和下划线')
  return name
}
const root = (name) => join(home, id(name))
const head = (name) => join(root(name), 'project.json')
const item = (name, revision) => join(root(name), 'versions', String(revision) + '.json')
const proposal = (project, author, revision) =>
  join(root(project), 'proposals', revision + '-' + id(author) + '.json')

async function store(project, draft) {
  const file = join(root(project), 'head-' + draft.revision + '.tmp')
  await write(file, draft)
  await rename(file, head(project))
}
async function commit(project, spec, revision, note) {
  const version = { revision, note, status: 'draft', spec: validate(spec) }
  // An exclusive revision file prevents two simultaneous reviews from silently overwriting each other.
  await write(item(project, revision), version, true)
  await writeFile(join(root(project), 'index.html'), playable(spec, engine))
  await store(project, version)
  return version
}

export async function projects() {
  await mkdir(home, { recursive: true })
  return (await readdir(home, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name)
}
export async function open(project) {
  const v = await read(head(project))
  const names = await readdir(join(root(project), 'proposals'))
  const proposals = await Promise.all(
    names
      .filter((n) => n.startsWith(v.revision + '-') && n.endsWith('.json'))
      .map((n) => read(join(root(project), 'proposals', n))),
  )
  return { ...v, proposals }
}
export async function create(project, instruction) {
  const spec = typeof instruction === 'string' ? brief(instruction) : validate(instruction)
  await mkdir(home, { recursive: true })
  await mkdir(root(project))
  for (const dir of ['versions', 'proposals', 'builds']) await mkdir(join(root(project), dir))
  return commit(project, spec, 1, '创建项目')
}
export async function propose(project, revision, author, patch) {
  const current = await read(head(project))
  if (current.revision !== revision) throw new Error('已出现新版本，请先重新读取项目')
  const tentative = combine(current.spec, [patch])
  const entry = { author: id(author), revision, patch }
  await write(proposal(project, author, revision), entry, true)
  return { entry, tentative }
}
export async function review(project, authors) {
  if (!Array.isArray(authors) || !authors.length || new Set(authors).size !== authors.length)
    throw new Error('请选择互不重复的提案作者')
  const current = await read(head(project))
  const contributions = await Promise.all(
    authors.map((author) => read(proposal(project, author, current.revision))),
  )
  const spec = combine(
    current.spec,
    contributions.map((change) => change.patch),
  )
  return commit(project, spec, current.revision + 1, '合并 ' + authors.join('、'))
}
export async function restore(project, revision) {
  if (!Number.isInteger(revision) || revision < 1) throw new Error('请选择已有版本号')
  const current = await read(head(project))
  const prior = await read(item(project, revision))
  return commit(project, prior.spec, current.revision + 1, '恢复版本 ' + revision)
}

export async function produce(project, { release = false, trailer = false, events } = {}) {
  const { verify } = await import('./qa.mjs')
  const { packageProject } = await import('./publish.js')
  const current = await read(head(project))
  const { revision, spec } = current
  const result = await verify(spec, engine, { trailer, events })
  const directory = join(root(project), 'builds', 'v' + revision)
  await mkdir(directory, { recursive: true })
  for (const [file, data] of Object.entries(result.assets)) await writeFile(join(directory, file), data)
  if (release) {
    const zip = packageProject(spec, engine, result.assets)
    await writeFile(join(directory, 'game.zip'), zip)
  }
  const latest = await read(head(project))
  if (latest.revision === revision)
    await store(project, { ...latest, status: release ? 'packaged' : 'tested' })
  return { revision, folder: directory, report: result.report, files: await readdir(directory) }
}
