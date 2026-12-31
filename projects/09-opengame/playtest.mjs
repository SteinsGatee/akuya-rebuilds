// Replay genuine standalone files using their visible controls, without manipulating game state.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { arcade, modes, preset } from './design.js'
import { playable } from './portable.js'
const engine = await readFile('engine.js', 'utf8')
const folder = await mkdtemp(join(tmpdir(), 'lode-'))
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
const errors = []
async function run(mode) {
  const page = await browser.newPage({
    viewport: { width: 420, height: 640 },
    reducedMotion: 'reduce',
    hasTouch: true,
    offline: true,
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const key = (code) => page.keyboard.press(code)
  const wait = (ms) => page.clock.runFor(ms)
  const state = () => page.locator('#stage').getAttribute('data-state')
  const score = async (n) =>
    assert.match(await page.locator('#score').textContent(), new RegExp('★ ' + n + ' /'))
  const tap = (x, y) => page.touchscreen.tap(x, y)
  const capture = async (label) => {
    if (process.env.ARCADE_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.ARCADE_SCREENSHOTS, mode + '-' + label + '.png') })
  }
  const boardTap = (i) => tap(40 + 85 * ((i % 4) + 0.5), 116 + 85 * (Math.floor(i / 4) + 0.5))
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('requestfailed', (r) => errors.push(r.url()))
  const start = Date.now()
  await page.clock.install({ time: start })
  await page.clock.pauseAt(start + 1000)
  const spec = preset(mode)
  if (arcade(mode)) spec.goal = 3
  const file = join(folder, mode + '.html')
  await writeFile(file, playable(spec, engine))
  await page.goto(pathToFileURL(file).href)
  assert.equal(await state(), 'ready')
  await capture('ready')
  await click('开始游戏')
  await wait(125)
  assert.equal(await state(), 'play')
  await key('Escape')
  assert.equal(await state(), 'paused')
  const countdown = await page.locator('#time').textContent()
  await wait(1100)
  assert.equal(await page.locator('#time').textContent(), countdown)
  await click('继续游戏')
  await click('重玩')
  assert.equal(await state(), 'play')
  if (mode === 'catch') {
    await wait(1900)
    await score(1)
    await page.keyboard.down('ArrowLeft')
    await wait(300)
    await page.keyboard.up('ArrowLeft')
    await wait(780)
    await score(2)
    await capture('active')
    await tap(112, 420)
    await wait(2250)
  }
  if (mode === 'jump') {
    await wait(1250)
    await key('Space')
    await wait(510)
    await capture('active')
    await wait(880)
    await tap(220, 220)
    await wait(1370)
    await key('Space')
    await wait(800)
  }
  if (mode === 'orbit') {
    await wait(690)
    await key('Space')
    await wait(800)
    await capture('active')
    await tap(200, 300)
    await wait(1210)
    await key('Space')
  }
  if (mode === 'tap') {
    await key('5')
    await wait(100)
    await score(1)
    await capture('active')
    await tap(210, 399)
    await key('5')
  }
  if (mode === 'garden' || mode === 'pipes') {
    const limit = mode === 'garden' ? 16 : 30
    await wait(34)
    for (let i = 0; i < limit && (await state()) === 'play'; i++) {
      await click('提示')
      await wait(32)
      if (i === 2) await capture('active')
      await key('Space')
      await wait(32)
    }
  }
  if (mode === 'maze') {
    const buttons = { U: 'ArrowUp', D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight' }
    await click('向下')
    await wait(50)
    for (const [i, d] of [...'DRRDDLLDDRRRRUUUUUULLRRRRDDDDDD'].entries()) {
      await key(buttons[d])
      await wait(32)
      if (i === 17) await capture('active')
    }
  }
  if (mode === 'pairs') {
    // Read aloud the revealed cards just as a keyboard player can, then revisit each pair.
    const faces = new Map(),
      matched = new Set()
    for (let i = 0; i < 16; i++) {
      await boardTap(i)
      await wait(45)
      const label = await page.locator('canvas').getAttribute('aria-label')
      const face = label.split('，')[1]
      assert.notEqual(face, '未翻开')
      if (!faces.has(face)) faces.set(face, [])
      faces.get(face).push(i)
      if (i % 2 === 1) {
        if (faces.get(face).includes(i - 1)) matched.add(face)
        await wait(730)
      }
      if (i === 6) await capture('active')
    }
    assert.equal(faces.size, 8)
    for (const [name, [a, b]] of faces)
      if (!matched.has(name)) {
        await boardTap(a)
        await boardTap(b)
        await wait(45)
      }
  }
  assert.equal(await state(), 'won', mode + ' score ' + (await page.locator('#score').textContent()))
  await capture('won')
  await click('再玩一次')
  await wait(45)
  assert.equal(await state(), 'play')
  if (arcade(mode)) {
    await score(0)
    await wait(6600)
    assert.equal(await state(), 'lost')
    await capture('lost')
    await click('再玩一次')
    await score(0)
  }
  console.log(mode, 'OK', arcade(mode) ? 'win, miss, retry' : 'solved and restarted')
  await page.close()
}
try {
  for (const mode of Object.keys(modes)) await run(mode)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await rm(folder, { recursive: true, force: true })
}
