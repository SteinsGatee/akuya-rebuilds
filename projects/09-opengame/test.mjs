import { chromium } from 'playwright'
import { createServer, preview } from 'vite'
import { createServer as http } from 'node:http'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { brief, modes, preset, remix, validate } from './design.js'
import { combine } from './agent.mjs'
import { playable } from './portable.js'

const base = preset()
const engine = await readFile('engine.js', 'utf8')
const cli = (...args) => execFileSync(process.execPath, ['arcade.mjs', ...args], { encoding: 'utf8' })
assert.deepEqual(JSON.parse(await readFile('examples/boat.json', 'utf8')), base)
assert.equal(await readFile('examples/boat.html', 'utf8'), playable(base, engine))
assert.equal(brief('森林迷宫，种子 211').seed, 211)
assert.equal(brief('跑酷《月球》简单').lives, 5)
assert.equal(brief('日落翻牌，时限 80 秒').seconds, 80)
assert.equal(brief('make a harder garden').mode, 'garden')
assert.equal(brief('紫色跑酷目标10分').theme, 'violet')
assert.throws(() => brief('跑酷速度 1000%'))
assert.throws(() => brief('迷宫 6 条命'))
assert.throws(() => brief('日落接星 15 秒，目标 20 分'))
assert.throws(() => remix(base, { script: 'hello' }))
assert.throws(() => validate({ ...base, mode: ['catch'] }))
assert.throws(() => combine(base, [{ speed: 120 }, { speed: 90 }]))
assert.equal(combine(base, [{ theme: 'dawn' }, { speed: 75 }]).speed, 75)
assert.equal(JSON.parse(cli('new', '森林迷宫')).mode, 'maze')
assert.equal(JSON.parse(cli('edit', 'examples/boat.json', '5 条命')).lives, 5)
const merged = JSON.parse(cli('merge', 'examples/boat.json', 'examples/art.json', 'examples/rules.json'))
assert.equal(merged.title, '橘子海')
assert.equal(merged.speed, 90)
assert(!playable({ ...base, title: '</script><p>' }, engine).includes('</script><p>'))
const requests = [
  { id: 1, method: 'initialize' },
  { method: 'notifications/initialized' },
  { id: 2, method: 'tools/list' },
  { id: 3, method: 'tools/call', params: { name: 'arcade_draft', arguments: { instruction: '森林迷宫' } } },
  { id: 4, method: 'tools/call', params: { name: 'arcade_export', arguments: { spec: base } } },
  {
    id: 5,
    method: 'tools/call',
    params: {
      name: 'arcade_merge',
      arguments: { spec: base, patches: [{ theme: 'dawn' }, { theme: 'mint' }] },
    },
  },
]
const replies = execFileSync(process.execPath, ['arcade.mjs', 'mcp'], {
  input: requests.map((r) => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n') + '\n',
  encoding: 'utf8',
})
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line).result)
assert.equal(replies.length, 5)
assert.equal(replies[1].tools.length, 4)
assert.equal(JSON.parse(replies[2].content[0].text).mode, 'maze')
assert.equal(replies[3].content[0].text, playable(base, engine))
assert(replies[4].isError)
console.log('Spec validation, collaboration, CLI and MCP OK')

const provider = http(async (req, res) => {
  let text = ''
  for await (const part of req) text += part
  const { messages, model } = JSON.parse(text)
  const { instruction } = JSON.parse(messages[1].content)
  const patch =
    instruction === '非法字段' ? { code: 'danger' } : { mode: 'orbit', title: '飞星计划', speed: 110 }
  res.setHeader('Content-Type', 'application/json')
  if (model !== 'test' || req.headers.authorization) res.statusCode = 400
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(patch) } }] }))
})
await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve))
process.env.ARCADE_MODEL = 'test'
process.env.ARCADE_URL = 'http://127.0.0.1:' + provider.address().port
delete process.env.ARCADE_TOKEN
const errors = []
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
let dev, production
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 810 }, hasTouch: true })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('400 (Bad Request)')) errors.push(m.text())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const game = page.frameLocator('iframe')
  const heading = (title) => game.getByRole('heading', { name: title, exact: true }).waitFor()
  dev = await createServer({ logLevel: 'error', server: { host: '127.0.0.1', port: 0, hmr: false } })
  await dev.listen()
  await page.goto(dev.resolvedUrls.local[0])
  await heading(base.title)
  await page.getByRole('checkbox').check()
  await page.getByLabel('模型助手').fill('星际轨道')
  await button('应用改编').click()
  await heading('飞星计划')
  await page.getByLabel('模型助手').fill('非法字段')
  await button('应用改编').click()
  await page.getByText(/未定义的作品字段/).waitFor()
  await heading('飞星计划')
  await page.goto('about:blank')
  await dev.close()
  dev = null
  production = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  await page.goto(production.resolvedUrls.local[0])
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await heading(base.title)
  await page.getByLabel('规则助手').fill('星云跑酷，5 条命，目标 6 分，标题《月上行》')
  await button('应用改编').click()
  await heading('月上行')
  await button('↶ 撤销').click()
  await heading(base.title)
  await button('↷ 重做').click()
  await heading('月上行')
  await page.getByRole('slider', { name: '机会' }).press('ArrowLeft')
  await button('日落').click()
  const [json] = await Promise.all([page.waitForEvent('download'), button('保存 JSON').click()])
  const spec = JSON.parse(await readFile(await json.path(), 'utf8'))
  assert.equal(spec.lives, 4)
  assert.equal(spec.theme, 'dawn')
  assert.equal(spec.goal, 6)
  const [file] = await Promise.all([page.waitForEvent('download'), button('↓ 导出游戏 HTML').click()])
  const html = await readFile(await file.path(), 'utf8')
  assert.equal(html, playable(spec, engine))
  await page.reload()
  await heading('月上行')
  await page.locator('input[type=file]').setInputFiles('examples/boat.json')
  await heading(base.title)
  for (const [width, height] of [
    [1024, 600],
    [375, 812],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const start = game.getByRole('button', { name: '开始游戏' })
    await start.tap()
    await game.getByRole('button', { name: '暂停' }).tap()
    await game.getByRole('button', { name: '继续游戏' }).tap()
    if (process.env.ARCADE_SCREENSHOTS)
      await page.screenshot({ path: process.env.ARCADE_SCREENSHOTS + '/app-' + width + '.png' })
    await page.reload()
    await heading(base.title)
  }
  await page.setViewportSize({ width: 420, height: 640 })
  const exported = await file.path()
  const standalone = await browser.newPage({ offline: true, viewport: { width: 420, height: 640 } })
  standalone.on('pageerror', (e) => errors.push(e.message))
  // Playwright stores downloads without their original extension.
  await file.saveAs(exported + '.html')
  await standalone.goto(pathToFileURL(exported + '.html').href)
  await standalone.getByRole('button', { name: '开始游戏' }).click()
  assert.equal(await standalone.locator('#hearts').innerText(), '♥♥♥♥')
  assert.equal(await standalone.locator('#score').innerText(), '★ 0 / 6')
  assert.deepEqual(errors, [])
  console.log('Model API fixture, browser edits, undo, mobile touch and actual offline download OK')
} finally {
  await browser.close()
  await dev?.close()
  await production?.close()
  provider.close()
}
