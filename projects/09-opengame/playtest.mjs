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
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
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
  if (arcade(mode)) {
    spec.goal = 3
    spec.seconds = 15
  }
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
  await capture('active-start')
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
  const label = () => page.locator('canvas').getAttribute('aria-label')
  if (mode === 'stack') {
    for (const delay of [945, 925, 898]) {
      await wait(delay)
      await key('Space')
    }
  }
  if (mode === 'channel') {
    await wait(1540)
    await key('ArrowRight')
    await wait(1450)
    await key('ArrowLeft')
    await wait(1540)
  }
  if (mode === 'glider') {
    for (let i = 0; i < 7; i++) {
      if ((await state()) !== 'play') break
      await tap(210, 320)
      await wait(850)
    }
  }
  if (mode === 'aim') {
    await key('Space')
    await wait(1800)
    await tap(170, 270)
    await wait(1470)
    await key('Space')
    await wait(480)
  }
  if (mode === 'rebound') {
    for (let step = 0; step < 34 && (await state()) === 'play'; step++) {
      await wait(250)
      if ((await state()) === 'play') await tap(Number((await label()).match(/\d+/)[0]), 460)
    }
  }
  if (mode === 'balance') {
    await key('ArrowLeft')
    await wait(3220)
  }
  if (mode === 'tower') {
    for (let i = 0; i < 23 && (await state()) === 'play'; i++) {
      await wait(200)
      const [row, target] = (await label()).match(/\d+/g).map(Number)
      if (row !== target) await tap(94, 183 + 110 * (target - 1))
    }
  }
  if (mode === 'echo') {
    for (let round = 0; round < 4; round++) {
      let previous = ''
      const seen = []
      for (let i = 0; i < 50; i++) {
        await wait(95)
        const s = await label()
        if (s === '轮到你') break
        if (s !== previous && s.startsWith('亮起')) seen.push(s.at(-1))
        previous = s
      }
      assert.equal(seen.length, round + 2)
      for (const choice of seen) await key(choice)
    }
  }
  if (mode === 'hanoi') for (const k of '13123213212313') await key(k)
  if (mode === 'picture') {
    const rows = ['01010', '11111', '11111', '01110', '00100']
    for (let i = 0; i < 25; i++)
      if (rows.join('')[i] === '1') await tap(121 + (i % 5) * 58, 187 + Math.floor(i / 5) * 58)
  }
  if (mode === 'warehouse') {
    await click('向上')
    await key('ArrowUp')
  }
  if (mode === 'route')
    for (const d of 'RRDLLDRR') await key({ R: 'ArrowRight', D: 'ArrowDown', L: 'ArrowLeft' }[d])
  if (mode === 'fuse')
    for (let i = 0; i < 16; i += 2) await tap(82 + (i % 4) * 85, 172 + Math.floor(i / 4) * 85)
  if (mode === 'slide')
    for (const i of [5, 4, 7, 6, 3, 4, 7, 8]) await tap(96 + (i % 3) * 113, 186 + Math.floor(i / 3) * 113)
  if (mode === 'math') {
    for (let i = 0; i < 6; i++) {
      await wait(35)
      const [a, op, b, , ...choices] = (await label()).split(' ')
      const answer = op === '+' ? +a + +b : op === '-' ? a - b : a * b
      await key(String(1 + choices.indexOf(String(answer))))
    }
  }
  if (mode === 'story') {
    await key('1')
    await key('1')
    await key('1')
  }
  if (mode === 'voyage') for (const k of '13113121') await key(k)
  assert.equal(await state(), 'won', mode + ' score ' + (await page.locator('#score').textContent()))
  await capture('won')
  await click('再玩一次')
  await wait(45)
  assert.equal(await state(), 'play')
  if (arcade(mode)) {
    await score(0)
    if (mode === 'balance') {
      for (let i = 0; i < 35 && (await state()) === 'play'; i++) {
        await key('ArrowRight')
        await key('ArrowRight')
        await key('ArrowRight')
        await wait(275)
      }
    }
    await wait(15900)
    assert.equal(await state(), 'lost')
    await capture('lost')
    await click('再玩一次')
    await score(0)
  }
  console.log(mode, 'OK', arcade(mode) ? 'win, miss, retry' : 'solved and restarted')
  await page.close()
}
try {
  for (const mode of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(modes)) await run(mode)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await rm(folder, { recursive: true, force: true })
}
