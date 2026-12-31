import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const folder = await mkdtemp(join(tmpdir(), 'pairdesk-'))
const proc = spawn(
  'python3',
  ['-u', 'share.py', '--demo', '--control', '--folder', folder, '--clipboard', '--port', '0'],
  { stdio: ['ignore', 'pipe', 'inherit'] },
)
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  const url = (await lines.next()).value
  const code = (await lines.next()).value.split(' ')[1]
  const page = await browser.newPage({ viewport: { width: 1240, height: 850 }, acceptDownloads: true })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (e) => {
    if (e.type() === 'error') console.error(e.text())
  })
  await page.goto(url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.getByLabel('一次性连接码').fill(code)
  await button('请求连接').click()
  await button('画面设置').click()
  await page.getByLabel('显示器', { exact: true }).selectOption('1')
  await page.getByLabel('画质').selectOption('92')
  await page.getByLabel('帧率').selectOption('20')
  await page.getByText('1280 × 720', { exact: true }).waitFor()
  await page.waitForFunction(() => document.querySelector('img').naturalWidth === 1280)
  const graphic = page.locator('img')
  const initial = (await graphic.boundingBox()).width
  await button('放大').click()
  assert((await graphic.boundingBox()).width > initial * 1.1)
  await button('重置缩放').click()
  const [item] = await Promise.all([page.waitForEvent('download'), button('保存截图').click()])
  const png = await readFile(await item.path())
  assert.equal(png.readUInt32BE(16), 1280)
  await button('文字输入').click()
  const text = page.getByLabel('传输文字')
  await text.fill('桌面文本，含中文。')
  await button('写入剪贴板').click()
  await text.fill('')
  await button('读取剪贴板').click()
  await page.getByText('已取回共享端文字').waitFor()
  assert.equal(await text.inputValue(), '桌面文本，含中文。')
  await button('输入到窗口').click()
  await button('共享文件').click()
  await button('新建文件夹').click()
  await page.getByLabel('文件夹名称').fill('图纸')
  await button('创建').click()
  await button('图纸').click()
  await page.getByText('共享目录/图纸').waitFor()
  await page.waitForFunction(() => !document.querySelector('input[type=file]').disabled)
  const payload = Buffer.from('triangle 123\n'.repeat(21500))
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '测试.txt', mimeType: 'text/plain', buffer: payload })
  await page.getByText('已完成 测试.txt').waitFor()
  assert.deepEqual(await readFile(join(folder, '图纸', '测试.txt')), payload)
  const [copy] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /测试.txt/ }).click(),
  ])
  assert.deepEqual(await readFile(await copy.path()), payload)
  console.log('JPEG, multi-monitor, snapshot, clipboard and bidirectional transfer verified')
  await button('画面设置').click()
  for (const codec of ['VP8', 'H264']) {
    await page.getByLabel('传输', { exact: true }).selectOption(codec)
    await page.waitForFunction(() => {
      const v = document.querySelector('video')
      return !v.hidden && v.videoWidth > 600 && v.currentTime > 0.1
    })
    await page.locator('video').click()
    await page.getByText(codec === 'VP8' ? '练习点击 1 次' : '练习点击 2 次').waitFor()
    assert.equal(await page.locator('video').evaluate((el) => el.srcObject.getAudioTracks().length), 1)
    if (process.env.CAPTURE && codec === 'VP8') await page.screenshot({ path: 'examples/webrtc.png' })
    await page.getByLabel('传输', { exact: true }).selectOption('JPEG')
    await page.locator('img').waitFor()
    console.log(codec, 'received real frames, an audio track, and pointer input')
  }
  await page.setViewportSize({ width: 375, height: 800 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('结束共享').click()
  await page.getByText('本次共享已结束。').waitFor()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  proc.kill()
  await rm(folder, { recursive: true, force: true })
}
