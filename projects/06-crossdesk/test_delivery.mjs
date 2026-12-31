import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const root = await mkdtemp(join(tmpdir(), 'pairdesk-practice-'))
const first = join(root, 'first'),
  second = join(root, 'second')
await mkdir(first)
await mkdir(second)
const children = []
function processFor(args, codes = {}) {
  const proc = spawn('python3', ['-u', ...args], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, ...codes },
  })
  children.push(proc)
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
  async function until(prefix) {
    const deadline = AbortSignal.timeout(12000)
    const expired = new Promise((_, reject) =>
      deadline.addEventListener('abort', () => reject(new Error('Waiting for ' + prefix)), { once: true }),
    )
    while (true) {
      const { done, value } = await Promise.race([lines.next(), expired])
      if (done) throw new Error('Practice process exited before ' + prefix)
      if (value.includes(prefix)) return value
    }
  }
  return { send: (line) => proc.stdin.write(line + '\n'), until }
}
async function launch(folder) {
  const proc = processFor(['share.py', '--demo', '--port', '0', ...(folder ? ['--inbox', folder] : [])])
  const url = await proc.until('http://127.0.0.1:')
  const code = (await proc.until('一次性连接码')).split(' ')[1]
  return { ...proc, url, code }
}

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const left = await launch(first)
  const right = await launch(second)
  const viewOnly = await launch()
  const operator = processFor(['client.py', 'gallery', left.url, right.url, viewOnly.url], {
    PAIRDESK_CODE_1: left.code,
    PAIRDESK_CODE_2: right.code,
    PAIRDESK_CODE_3: viewOnly.code,
  })
  for (const host of [left, right]) {
    await host.until('输入 YES 配对')
    host.send('YES')
  }
  const url = await operator.until('/#wall')
  const code = (await operator.until('一次性查看码')).split(' ')[1]
  const page = await browser.newPage({
    viewport: { width: 1320, height: 950 },
    reducedMotion: 'reduce',
    hasTouch: true,
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const label = (name) => page.getByLabel(name, { exact: true })
  const wait = async (phase, n) =>
    page.waitForFunction(
      ([state, count]) =>
        [...document.querySelectorAll('.transfer')].filter((r) => r.dataset.phase === state).length === count,
      [phase, n],
    )
  page.setDefaultTimeout(15000)
  await page.goto(url)
  await label('查看码').fill(code)
  await button('打开多屏查看').click()
  await page.waitForFunction(
    () => document.images.length === 3 && [...document.images].every((i) => i.naturalWidth),
  )
  await button('全选当前').click()
  assert(await button('投递文件').isDisabled(), 'a host without an inbox must not be a recipient')
  await label('选择设备 3').uncheck()
  await button('设备分组').click()
  await label('组名').fill('校对组')
  await button('应用分组').click()
  await label('筛选分组').selectOption('校对组')
  assert.equal(await page.locator('article:not([hidden])').count(), 2)
  await button('设备分组').click()
  const [file] = await Promise.all([page.waitForEvent('download'), button('导出分组').click()])
  const prefs = JSON.parse(await readFile(await file.path(), 'utf8'))
  assert.equal(prefs.length, 3)
  assert.deepEqual(Object.keys(prefs[0]).sort(), ['address', 'group', 'name'])
  prefs[0].name = '春风工作台'
  prefs[1].name = '秋叶工作台'
  await label('选择分组 JSON').setInputFiles({
    name: 'groups.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(prefs)),
  })
  await page.getByText(/春风工作台/).waitFor()
  await label('搜索设备').fill('春风')
  assert.equal(await page.locator('article:not([hidden])').count(), 1)
  await label('搜索设备').fill('')
  await label('筛选状态').selectOption('inbox')
  assert.equal(await page.locator('article:not([hidden])').count(), 2)
  await button('全选当前').click()
  assert(await button('投递文件').isEnabled())
  const docs = [
    { name: '本期说明.txt', mimeType: 'text/plain', buffer: Buffer.from('练习版本。') },
    { name: 'picture.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(700000, 147) },
    { name: 'empty.dat', mimeType: 'application/octet-stream', buffer: Buffer.alloc(0) },
  ]
  async function send() {
    await button('投递文件').click()
    await label('选择投递文件').setInputFiles(docs)
    await button('确认投递给 2 台').click()
    await wait('waiting', 2)
  }
  await send()
  await Promise.all([left.until('输入 y 1'), right.until('输入 y 1')])
  assert.deepEqual(await readdir(first), [])
  assert.deepEqual(await readdir(second), [])
  left.send('y 1')
  right.send('n 1')
  await wait('done', 1)
  await wait('rejected', 1)
  assert.deepEqual(await readdir(second), [])
  const received = await readdir(first)
  assert.equal(received.length, 1)
  assert.match(received[0], /^收件-/)
  for (const item of docs) assert.deepEqual(await readFile(join(first, received[0], item.name)), item.buffer)
  if (process.env.CAPTURE) await page.screenshot({ path: 'examples/delivery.png' })
  await button('收起结果').click()
  await send()
  await Promise.all([left.until('输入 y 2'), right.until('输入 y 2')])
  await button('取消设备 1 投递').click()
  await wait('cancelled', 1)
  right.send('p')
  await wait('cancelled', 2)
  assert.deepEqual(await readdir(first), received)
  assert.deepEqual(await readdir(second), [])
  await button('收起结果').click()
  right.send('p')
  await label('选择设备 2').waitFor()
  await label('选择设备 2').check()
  await send()
  await Promise.all([left.until('输入 y 3'), right.until('输入 y 3')])
  left.send('y 3')
  right.send('y 3')
  await wait('done', 2)
  for (const [folder, count] of [
    [first, 2],
    [second, 1],
  ]) {
    const results = await readdir(folder)
    assert.equal(results.length, count)
    for (const item of docs)
      assert.deepEqual(await readFile(join(folder, results[0], item.name)), item.buffer)
  }
  await button('收起结果').click()
  await label('筛选状态').selectOption('any')
  await button('放大设备 1').click()
  await page.waitForFunction(() => document.querySelector('article:not([hidden]) img').naturalWidth === 1024)
  await button('放大预览').click()
  await page.getByText('125%', { exact: true }).waitFor()
  const image = page.getByRole('img', { name: '设备 1', exact: true })
  const current = await image.boundingBox()
  await image.press('ArrowRight')
  assert((await image.boundingBox()).x < current.x)
  await image.press('f')
  await page.getByText('100%', { exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await button('放大预览').tap()
  await page.getByText('125%', { exact: true }).waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('返回总览').tap()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('全部断开').tap()
  await page.getByText('本次多屏查看已结束。').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    '3 practice hosts · group import/filter, local zoom, 3 files, approval, refusal, withdrawal and pause OK',
  )
} finally {
  await browser.close()
  children.reverse().forEach((p) => p.kill())
  await rm(root, { recursive: true, force: true })
}
