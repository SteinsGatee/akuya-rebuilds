import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { catalog, getEffect, spriteSheet } from './index.js'
import { actFor, moves, recipe, validate } from './composition.js'
import { atlas, audit, gif, sourceFor } from './media.js'
import { png } from './png.js'

const {
  positionals: [id, output, color],
  values,
} = parseArgs({
  allowPositionals: true,
  options: {
    list: { type: 'boolean' },
    moves: { type: 'boolean' },
    new: { type: 'boolean' },
    act: { type: 'boolean' },
    all: { type: 'boolean' },
    group: { type: 'string' },
    gif: { type: 'boolean' },
    mp4: { type: 'boolean' },
    check: { type: 'boolean' },
    columns: { type: 'string' },
    seed: { type: 'string' },
    flip: { type: 'boolean' },
  },
})
const save = (file, obj) => writeFile(file, JSON.stringify(obj, null, 2) + '\n')
const opts = { palette: color, flip: values.flip || false, seed: Number(values.seed ?? 1) }
const columns = values.columns ? Number(values.columns) : undefined
async function exportOne(input, base) {
  const source = sourceFor(input, opts)
  if (values.check) {
    const report = audit(source)
    console.log(JSON.stringify({ id: source.id || source.name, ...report }))
    if (!report.reproducible || !report.changes || report.blank === report.frames) process.exitCode = 1
    if (!values.gif && !values.mp4) return
  }
  const sheet = typeof input === 'string' ? spriteSheet(input, opts, columns) : source.sheet(columns)
  await writeFile(base + '.png', png(sheet))
  await save(base + '.json', atlas(sheet, basename(base)))
  if (values.gif) await writeFile(base + '.gif', await gif(source))
  if (values.mp4) {
    const data = []
    for (let i = 0; i < source.frames; i++) data.push(Buffer.from(source.render(i, [23, 22, 44, 255])))
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        '-s',
        source.width + 'x' + source.height,
        '-framerate',
        String(source.fps),
        '-i',
        'pipe:0',
        '-vf',
        'scale=iw*6:ih*6:flags=neighbor',
        '-an',
        '-vcodec',
        'libx264',
        '-movflags',
        '+faststart',
        '-crf',
        '17',
        '-pix_fmt',
        'yuv420p',
        base + '.mp4',
      ],
      { input: Buffer.concat(data) },
    )
  }
}

async function main() {
  if (values.moves) {
    for (const [id, act] of Object.entries(moves)) console.log(id + '\t' + act.name)
    return
  }
  if (values.all || values.group) {
    const matches = catalog().filter((f) => !values.group || f.category === values.group)
    if (!matches.length) throw new Error('没有这个分类')
    const folder = id || 'sheets'
    if (!values.check || values.gif || values.mp4) await mkdir(folder, { recursive: true })
    for (const fx of matches) await exportOne(values.act ? actFor(fx.id) : fx.id, join(folder, fx.id))
    return
  }
  if (!id || values.list) {
    for (const { id, category, name } of catalog()) console.log([category, id, name].join('\t'))
    return
  }
  if (values.new) {
    const data = Object.hasOwn(moves, id) || values.act ? actFor(id) : recipe(getEffect(id).id, opts)
    return writeFile(output || 'custom.fx.json', JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  }
  const input = id.endsWith('.json')
    ? validate(JSON.parse(await readFile(id, 'utf8')))
    : Object.hasOwn(moves, id) || values.act
      ? actFor(id)
      : id
  const base = output || basename(id, '.json')
  if (resolve(base + '.json') === resolve(id)) throw new Error('请指定另一个输出名称以保留配方')
  await exportOne(input, base)
}
try {
  await main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
