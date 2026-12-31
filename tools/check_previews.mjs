/** Test the exact archive advertised in the README, with network disabled. */
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const require = createRequire(new URL('../projects/04-portwatch-vi/package.json', import.meta.url))
const { chromium } = require('playwright-core')
const folder = await mkdtemp(join(tmpdir(), 'akuya preview '))
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  execFileSync('unzip', ['-q', 'examples/try-it.zip', '-d', folder])
  const page = await browser.newPage({
    offline: true,
    reducedMotion: 'reduce',
    viewport: { width: 1200, height: 850 },
  })
  page.setDefaultTimeout(7000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('unexpected network access: ' + r.url())
  })
  async function visit(name) {
    await page.goto(pathToFileURL(join(folder, name)).href)
    await page.waitForFunction(() => document.body.innerText.length > 0)
    console.log(name, await page.title())
  }
  async function download(button) {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: button }).click(),
    ])
    return readFile(await file.path())
  }

  await visit('04-Pitboard.html')
  await page.getByLabel('查找项目').fill('VIctory')
  await page.locator('.line').first().click()
  assert.equal(await page.locator('.detail li').count(), 6)
  await visit('05-Cutplane.html')
  await page.getByText('闭合实体').waitFor()
  await page.getByLabel('长度', { exact: true }).fill('80')
  await page.getByLabel('长度', { exact: true }).press('Enter')
  await page.waitForFunction(() => document.querySelector('.labels text')?.textContent === '80')
  await page.getByRole('button', { name: '撤销' }).click()
  assert((await download(/^导出$/)).equals(await readFile('projects/05-forma/examples/hub.stl')))
  const format = page.getByLabel('文件格式')
  await format.selectOption('glb')
  const model = await download(/^导出$/)
  assert.equal(model.toString('ascii', 0, 4), 'glTF')
  assert.equal(model.readUInt32LE(8), model.length)
  await format.selectOption('3mf')
  assert.equal((await download(/^导出$/)).readUInt32LE(0), 0x04034b50)
  await visit('13-PixelFX.html')
  await page.getByLabel('搜索特效').fill('jelly')
  await page.getByRole('button', { name: '水母', exact: true }).click()
  assert.equal((await download(/下载序列图 PNG/)).readUInt32BE(16), 288)
  await visit('20-Lantern.html')
  await page.getByRole('button', { name: '镜头 2', exact: true }).click()
  assert.equal((await download('保存当前帧')).readUInt32BE(16), 540)
  await visit('09-Arcade.html')
  const frame = page.frameLocator('iframe')
  await frame.getByRole('button', { name: '开始游戏' }).press('Enter')
  await frame.locator('[data-state="play"]').waitFor()
  assert.match((await download(/导出游戏 HTML/)).toString(), /<!doctype html>/i)
  const games = await readdir(join(folder, 'games'))
  assert.equal(games.length, 100)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const file of games) {
    await visit('games/' + file)
    await page.locator('#play').press('Enter')
    await page.locator('[data-state="play"]').waitFor()
    await page.locator('#pause').click()
    await page.locator('[data-state="paused"]').waitFor()
    await page.locator('#play').click()
    await page.locator('[data-state="play"]').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
  console.log('5 local editors and 100 standalone games verified without network access.')
} finally {
  await browser.close()
  await rm(folder, { recursive: true, force: true })
}
