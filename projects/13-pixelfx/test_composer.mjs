import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { unzipSync } from 'fflate'
import { catalog, frame } from './index.js'
import { createFrame, clearFrame, composite, createFx } from './runtime.js'
import { actFor, recipe, layer, createAct, bake, moves, validate } from './composition.js'
import { skeleton, staging, posedParts } from './actor.js'
import { sourceFor, audit, atlas } from './media.js'

const surface = createFrame(48, 48)
const fx = createFx('hearth', { layer: 'back', loop: false })
fx.draw(surface, 'front')
assert(!surface.pixels.some(Boolean))
fx.seek(7)
fx.draw(surface, 'back')
assert.deepEqual(composite(surface), frame('hearth', 7))
fx.update(2)
assert(fx.done)
clearFrame(surface)
const rotated = createFx('arrow', { angle: 90, scale: 0.8, light: 1 })
rotated.seek(13)
rotated.draw(surface)
assert(surface.light.some(Boolean))
assert.notDeepEqual(composite(surface), surface.pixels)
assert.notDeepEqual(surface.pixels, frame('arrow', 13))
assert.equal(skeleton().head.length, 3)
assert.notDeepEqual(skeleton({ lean: 35 }).head, skeleton().head)
assert(posedParts({ step: 3 }).front.pixels.some(Boolean))
assert.equal(Object.keys(moves).length, 12)
for (const key of Object.keys(moves)) {
  const r = actFor(key)
  const actor = createAct(r)
  const hit = r.hits[0].at
  const b = actor.pixels(hit)
  assert.deepEqual(actor.pixels(hit + 1), b, key + ' should freeze on contact')
  assert.notDeepEqual(actor.pixels(hit + 6), b)
  assert(staging(r, hit).stop)
  const report = audit(sourceFor(r))
  assert(report.reproducible)
  assert(report.changes > 10)
  const sheet = bake(r)
  const data = atlas(sheet, 'scene')
  assert.equal(data.meta.pixelfx.act.hits.length, r.hits.length)
  assert.equal(
    data.frames.reduce((s, x) => s + x.duration, 0),
    1750,
  )
}
for (const item of catalog()) {
  const act = createAct(item.id)
  assert.equal(act.spec.layers[1].id, item.id)
  assert(act.pixels(13).some(Boolean))
}
const invalid = recipe('coin')
invalid.layers.push(layer('rocket', 0, 77))
assert.throws(() => validate(invalid))
const tmp = await mkdtemp(join(tmpdir(), 'fx-test-'))
let server, browser
try {
  const cli = (...args) => execFileSync(process.execPath, ['export.mjs', ...args], { encoding: 'utf8' })
  const reports = cli('--all', '--check')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(reports.length, 244)
  assert(reports.every((r) => r.reproducible && r.changes > 0))
  cli('--all', join(tmp, 'atlas'))
  assert.equal((await readdir(join(tmp, 'atlas'))).length, 488)
  const name = join(tmp, 'motion')
  cli('examples/ice.fx.json', name, '--gif', '--mp4')
  const mp4 = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-of',
      'json',
      '-show_entries',
      'stream=codec_name,nb_frames',
      name + '.mp4',
    ]),
  )
  assert.equal(mp4.streams[0].codec_name, 'h264')
  assert.equal(Number(mp4.streams[0].nb_frames), 42)
  assert.equal((await readFile(name + '.gif')).subarray(0, 6).toString(), 'GIF89a')
  console.log(
    '244 transparent sheets exported · 12 action sequences · contact stop, layered animation, GIF + MP4 OK',
  )

  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  const page = await browser.newPage({
    reducedMotion: 'reduce',
    hasTouch: true,
    viewport: { width: 375, height: 812 },
  })
  const errors = []
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.getByRole('button', { name: /编排动作/ }).tap()
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  await dialog.getByLabel('载入动作').selectOption('rime')
  await button('＋ 添加图层').tap()
  await dialog.getByLabel('素材', { exact: true }).selectOption('hearth')
  await dialog.getByLabel('锚点').selectOption('head')
  await dialog.getByLabel('起始 X').fill('9')
  await dialog.getByLabel('起始 X').press('Enter')
  await button('检查').tap()
  await dialog.getByText(/触边/).waitFor()
  assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth))
  async function result(name) {
    const [download] = await Promise.all([page.waitForEvent('download'), button(name).tap()])
    return readFile(await download.path())
  }
  const recipeJSON = await result('配方 JSON')
  const layer5 = JSON.parse(recipeJSON).layers[4]
  assert.equal(layer5.anchor, 'head')
  assert.equal(layer5.x, 9)
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'copy.fx.json', mimeType: 'application/json', buffer: recipeJSON })
  const zip = unzipSync(await result('导出图集 ZIP'))
  assert.equal(Object.keys(zip).length, 3)
  const frames = JSON.parse(new TextDecoder().decode(zip['霜花阵.json']))
  assert.equal(frames.frames.length, 42)
  assert.equal(frames.meta.image, '霜花阵.png')
  assert.equal((await result('动图 GIF')).subarray(0, 6).toString(), 'GIF89a')
  await page.keyboard.press('Escape')
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(errors, [])
  console.log('Touch editor · attachment, recipe round trip and three-file ZIP verified')
} finally {
  await browser?.close()
  await server?.close()
  await rm(tmp, { recursive: true, force: true })
}
