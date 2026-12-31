import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { catalog, frame, getEffect, spriteSheet, SIZE, register } from './index.js'
import { png } from './png.js'

const effects = catalog()
assert.equal(effects.length, 244)
assert.equal(new Set(effects.map((f) => f.category)).size, 15)
const runs = new Set()
for (const fx of effects) {
  const samples = []
  for (let f = 0; f < fx.frames; f++) {
    const data = frame(fx.id, f)
    assert.equal(data.length, SIZE * SIZE * 4)
    assert.deepEqual(data, frame(fx.id, f + fx.frames))
    samples.push(Buffer.from(data).toString('base64'))
  }
  assert.ok(new Set(samples).size >= 5, fx.id + ' has too few visible poses')
  const signature = samples.join('')
  assert(!runs.has(signature), fx.id + ' duplicates another animation')
  runs.add(signature)
  const sheet = spriteSheet(fx.id)
  assert.equal(sheet.meta.tiles.length, fx.frames)
}
assert.throws(() => register(getEffect('coin')))
assert.throws(() => frame('invalid', 0))
assert.throws(() => frame('coin', 0, { palette: ['#gggggg'] }))
assert.notDeepEqual(frame('hearth', 3), frame('hearth', 3, { seed: 8 }))
const a = frame('archer', 6),
  b = frame('archer', 6, { flip: true })
for (let i = 0; i < SIZE * SIZE; i++) {
  const j = i - 2 * (i % SIZE) + SIZE - 1
  assert.deepEqual(a.slice(i * 4, i * 4 + 4), b.slice(j * 4, j * 4 + 4))
}
// The encoder emits one IDAT chunk. Compare raw pixels across zlib versions.
const scanlines = (bytes) => inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)))
assert.deepEqual(scanlines(png(spriteSheet('hearth'))), scanlines(await readFile('examples/hearth.png')))
console.log('244 effects · 5856 frames · deterministic replay, flip and transparent sheet OK')

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
const url = server.resolvedUrls.local[0]
const errors = []
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      reducedMotion: width < 500 ? 'reduce' : 'no-preference',
      hasTouch: width < 500,
    })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url())
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.goto(url)
    await page.locator('.tile').first().waitFor()
    if (width > 500) await button('Ⅱ 暂停全部').click()
    else assert(await button('▷ 播放全部').isVisible())
    await button('下一页').click()
    assert.match(await page.locator('.results').innerText(), /2 \/ 9/)
    await button('小动物').click()
    await page.getByLabel('搜索特效').fill('jelly')
    assert.equal(await page.locator('.tile').count(), 1)
    if (width < 500) await button('水母').tap()
    else await button('水母').press('Enter')
    assert.equal(await page.locator('h2').innerText(), '水母')
    await page.getByLabel('调色板').selectOption('熔岩')
    await button('↔ 镜像').click()
    await button('下一帧').click()
    assert.equal(await page.getByLabel('当前帧').inputValue(), '9')
    await button('上一帧').click()
    assert.equal(await page.getByLabel('当前帧').inputValue(), '8')
    for (const [name, ext] of [
      ['↓ 下载序列图 PNG', 'png'],
      ['帧表 JSON', 'json'],
    ]) {
      const [download] = await Promise.all([page.waitForEvent('download'), button(name).click()])
      assert.equal(download.suggestedFilename(), 'jelly.' + ext)
      const content = await readFile(await download.path())
      if (ext === 'json') assert.equal(JSON.parse(content).tiles.length, 24)
      else {
        assert.equal(content.readUInt32BE(16), 288)
        assert.equal(content.readUInt32BE(20), 192)
      }
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('Desktop keyboard and phone touch · search, step, recolor, mirror and PNG/JSON download OK')
} finally {
  await browser.close()
  await server.close()
}
