import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { editions } from './catalog.js'
import { preset, validate } from './design.js'
import { reference } from './routes.js'
import { simulate } from './simulation.js'
import { playable } from './portable.js'

const engine = await readFile('engine.js', 'utf8')
const directory = await mkdtemp(join(tmpdir(), 'lode-flight-'))
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
let server
const button = (page, name) => page.getByRole('button', { name, exact: true })
const capture = async (p, name) => {
  if (process.env.ARCADE_SCREENSHOTS)
    await p.screenshot({ path: join(process.env.ARCADE_SCREENSHOTS, name + '.png') })
}
async function offline(file) {
  const p = await browser.newPage({
    offline: true,
    viewport: { width: 420, height: 640 },
    reducedMotion: 'reduce',
    hasTouch: true,
  })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url())
  })
  // Passive draw instrumentation in an isolated browser, outside the shipped game.
  await p.addInitScript(() => {
    const original = WebGL2RenderingContext.prototype.drawArrays
    window.gpu = { calls: 0, triangles: 0, depth: false }
    WebGL2RenderingContext.prototype.drawArrays = function (mode, first, count) {
      if (mode === this.TRIANGLES) {
        window.gpu.calls++
        window.gpu.triangles += count / 3
        window.gpu.depth ||= this.isEnabled(this.DEPTH_TEST)
      }
      return original.call(this, mode, first, count)
    }
  })
  const start = Date.now()
  await p.clock.install({ time: start })
  await p.clock.pauseAt(start + 1000)
  await p.goto(pathToFileURL(file).href)
  const stage = p.locator('#stage')
  assert.equal(await stage.getAttribute('data-renderer'), 'webgl2', await p.locator('#prompt').textContent())
  const gpu = await p.evaluate(() => window.gpu)
  assert(gpu.depth && gpu.calls > 10 && gpu.triangles > 1000, JSON.stringify(gpu))
  return p
}
function execute(...args) {
  return execFileSync(process.execPath, ['arcade.mjs', ...args], { encoding: 'utf8' })
}
try {
  const base = preset('channel')
  assert.throws(() => validate({ ...base, flight: { ...base.flight, radius: 0 } }))
  assert.throws(() => validate({ ...base, flight: { ...base.flight, altitudes: [0, 2] } }))
  const distinct = new Set()
  for (const entry of editions('channel')) {
    const file = join(directory, entry.id + '.html'),
      config = join(directory, entry.id + '.json')
    await writeFile(config, execute('edition', entry.id))
    execute('export', config, file)
    const html = await readFile(file, 'utf8')
    assert.equal(html, playable(entry.spec, engine))
    const p = await offline(file)
    const stage = p.locator('#stage')
    await capture(p, entry.id + '-ready')
    const palette = await p
      .locator('canvas')
      .evaluate((canvas) => canvas.getContext('2d').getImageData(100, 250, 3, 3).data.join(','))
    distinct.add(palette)
    await button(p, '开始游戏').tap()
    let total = 0
    for (const [t, x, y] of reference(entry.spec)) {
      await p.clock.runFor(Math.round(t * 1000) - total)
      total = Math.round(t * 1000)
      await p.touchscreen.tap(x, y)
      if (total > 1550 && total < 2500) {
        await p.clock.runFor(185)
        total += 185
        await capture(p, entry.id + '-flight')
      }
    }
    await p.clock.runFor(1300)
    assert.equal(await stage.getAttribute('data-state'), 'won', entry.id)
    assert.match(
      await p.locator('#prompt').innerText(),
      new RegExp(entry.spec.goal + ' / ' + entry.spec.goal),
    )
    await capture(p, entry.id + '-won')
    await button(p, '再玩一次').tap()
    await p.keyboard.press('Escape')
    assert.equal(await stage.getAttribute('data-state'), 'paused')
    await p.close()
  }
  assert.equal(distinct.size, 4)
  console.log('All four offline 3D routes won via touch · WebGL 2 depth and geometry verified')

  const edited = { ...base, course: [2, 2, 0], goal: 3, flight: { ...base.flight, altitudes: [1, 1, 0] } }
  const late = simulate(edited, [
    [1.45, 350, 497],
    [3.4, 70, 544],
  ])
  assert(late.reference.misses > 0, 'last-moment input should not teleport the aircraft')
  const file = join(directory, 'test.html')
  await writeFile(file, playable(edited, engine))
  const latePage = await offline(file)
  await button(latePage, '开始游戏').click()
  await latePage.clock.runFor(1450)
  await latePage.keyboard.press('ArrowRight')
  await latePage.keyboard.press('ArrowUp')
  await latePage.clock.runFor(130)
  assert.equal(await latePage.locator('#hearts').innerText(), '♥♥')
  await latePage.clock.runFor(1540)
  assert.equal(await latePage.locator('#score').innerText(), '★ 1 / 3')
  await latePage.close()

  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  const studio = await browser.newPage({
    hasTouch: true,
    reducedMotion: 'reduce',
    viewport: { width: 375, height: 812 },
  })
  studio.on('pageerror', (e) => errors.push(e.message))
  studio.setDefaultTimeout(20000)
  await studio.goto(server.resolvedUrls.local[0])
  await studio.getByLabel('搜索玩法').fill('飞行')
  await button(studio, '立体飞行').tap()
  await studio.frameLocator('iframe').locator('[data-renderer="webgl2"]').waitFor()
  await button(studio, '编辑 3D 航线').tap()
  const dialog = studio.getByRole('dialog')
  await dialog.getByLabel('飞行场景').selectOption('night')
  await dialog.getByLabel('机身涂装').fill('#31a6cf')
  await dialog.getByLabel('跟拍距离').selectOption('wide')
  await dialog.getByLabel('相机视角').press('ArrowRight')
  await dialog.getByLabel('门环半径').press('ArrowRight')
  await button(dialog, '右上').tap()
  await button(dialog, '插入一门').tap()
  await button(dialog, '左下').tap()
  assert(await dialog.evaluate((d) => d.clientWidth >= d.scrollWidth))
  await capture(studio, 'flight-editor')
  await button(dialog, '应用航线').tap()
  await button(dialog, '返回试玩').tap()
  await studio.frameLocator('iframe').locator('[data-renderer="webgl2"]').waitFor()
  const [json] = await Promise.all([studio.waitForEvent('download'), button(studio, '保存 JSON').tap()])
  const spec = JSON.parse(await readFile(await json.path(), 'utf8'))
  assert.equal(spec.flight.scene, 'night')
  assert.equal(spec.flight.camera, 'wide')
  assert.equal(spec.flight.fov, 62)
  assert.equal(spec.flight.radius, 1.49)
  assert.deepEqual(spec.flight.altitudes.slice(0, 2), [1, 0])
  assert.deepEqual(spec.course.slice(0, 2), [2, 0])
  assert.equal(spec.goal, 8)
  assert.equal(simulate(spec).reference.state, 'won')
  const [download] = await Promise.all([
    studio.waitForEvent('download'),
    button(studio, '↓ 导出游戏 HTML').tap(),
  ])
  const site = join(directory, 'user.html')
  await download.saveAs(site)
  const game = await offline(site)
  await button(game, '开始游戏').tap()
  await game.touchscreen.tap(350, 497)
  await game.clock.runFor(1660)
  assert.equal(await game.locator('#score').innerText(), '★ 1 / 8')
  await game.touchscreen.tap(70, 548)
  await game.clock.runFor(1510)
  assert.equal(await game.locator('#score').innerText(), '★ 2 / 8')
  assert.deepEqual(errors, [])
  console.log('Late crossing, keyboard ascent, mobile scene editor and offline custom course OK')
} finally {
  await browser.close()
  await server?.close()
  await rm(directory, { recursive: true, force: true })
}
