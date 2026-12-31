import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright-core'

const processes = []
async function launch(args, extra = {}) {
  const child = spawn('python3', ['-u', ...args], {
    env: { ...process.env, ...extra },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  processes.push(child)
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const url = (await lines.next()).value
  const token = (await lines.next()).value?.split(' ')[1]
  assert.ok(url && token)
  return { url, token }
}
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const left = await launch(['share.py', '--demo', '--control', '--port', '0'])
  const right = await launch(['share.py', '--demo', '--port', '0'])
  const viewer = await launch(['client.py', 'gallery', left.url, right.url, '--allow-clicks'], {
    PAIRDESK_CODE_1: left.token,
    PAIRDESK_CODE_2: right.token,
  })
  const page = await browser.newPage({ viewport: { width: 1250, height: 780 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(viewer.url)
  await page.getByLabel('查看码').fill(viewer.token)
  await page.getByRole('button', { name: '打开多屏查看' }).click()
  await page.waitForFunction(
    () => document.images.length === 2 && Array.from(document.images).every((i) => i.naturalWidth > 200),
  )
  assert.equal(await page.getByText('可点击', { exact: true }).count(), 1)
  assert.equal(await page.getByText('仅查看', { exact: true }).count(), 1)
  await page.getByRole('button', { name: '放大设备 2' }).click()
  await page.getByRole('combobox', { name: '显示器' }).selectOption('2')
  await page.waitForFunction(() => document.querySelector('article:not([hidden]) img').naturalWidth === 1280)
  await page.getByRole('button', { name: '返回总览' }).click()
  await page.waitForFunction(
    () => document.images.length === 2 && Array.from(document.images).every((i) => i.naturalWidth === 680),
  )
  if (process.env.CAPTURE) await page.screenshot({ path: 'examples/wall.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByRole('button', { name: '全部断开' }).click()
  await page.getByText('本次多屏查看已结束。').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Two separate sessions, independent privileges, live thumbnails, monitor switch and phone layout OK',
  )
} finally {
  await browser.close()
  processes.reverse().forEach((p) => p.kill())
}
