import assert from 'node:assert/strict'
import { readFile, writeFile, rm, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { modes, preset, remix, validate } from './design.js'
import { boards, story } from './workshop.js'
import { library } from './catalog.js'
import { simulate } from './simulation.js'
import { unzipSync } from 'fflate'
import { preview } from 'vite'
import { chromium } from 'playwright'
assert.equal(Object.keys(modes).length, 25)
for (const id in modes) {
  const result = simulate(preset(id))
  assert.equal(result.reference.state, 'won', id)
  assert.equal(result.idle.state, 'lost', id)
  assert(result.reference.inputs >= result.weak.inputs || result.weak.state === 'lost')
}
for (const [id, board] of Object.entries(boards)) validate({ ...preset(id), board })
const trap = boards.warehouse.slice()
trap[1] = '#B....#'
trap[4] = '#.....#'
assert.throws(() => validate({ ...preset('warehouse'), board: trap }), /推到目标/)
assert.throws(() =>
  validate({
    ...preset('story'),
    dialogue: [
      {
        line: '开头',
        choices: [
          ['回去', 0],
          ['结束', 'lost'],
        ],
      },
    ],
  }),
)
assert.equal(simulate({ ...preset('story'), dialogue: story }).reference.state, 'won')
assert.throws(() => remix(preset(), { cta: { url: 'javascript:alert(1)', label: '不会执行' } }))
assert.throws(() => remix(preset(), { sprite: ['no'] }))
const bonus = simulate({ ...preset(), rules: [{ on: 'score', at: 1, give: 'time', value: 6 }] })
assert.equal(bonus.reference.bonus, 6)
assert.equal(simulate({ ...preset(), goal: 3 }).reference.state, 'won')
console.log(
  '25 full reference routes win, 25 idle routes lose. Solvable board, custom rules and story validation OK',
)

const starts = library()
assert.equal(starts.length, 100)
assert.equal(
  new Set(starts.map(({ spec: { title, theme, seed, ...logic } }) => JSON.stringify(logic))).size,
  100,
)
for (const { id, spec } of starts) {
  const results = simulate(spec)
  assert.equal(results.reference.state, 'won', id)
  assert.equal(results.idle.state, 'lost', id)
}
console.log('100 mechanically distinct starts · all won with controls, all lost when idle')
const folder = await mkdtemp(join(tmpdir(), 'arc-qa-'))
process.env.ARCADE_HOME = folder
const files = await import('./projects.mjs')
let browser, server
try {
  await files.create('demo', preset())
  await Promise.all([
    files.propose('demo', 1, 'writer', { title: '试映' }),
    files.propose('demo', 1, 'artist', { theme: 'dawn' }),
    files.propose('demo', 1, 'other', { theme: 'mint' }),
  ])
  await assert.rejects(files.review('demo', ['artist', 'other']), /冲突/)
  assert.equal((await files.open('demo')).revision, 1)
  await files.review('demo', ['artist', 'writer'])
  assert.equal((await files.open('demo')).spec.title, '试映')
  await assert.rejects(files.propose('demo', 1, 'stale', { title: '旧版' }), /新版本/)
  assert.equal((await files.restore('demo', 1)).revision, 3)
  assert.equal((await files.open('demo')).spec.theme, 'tide')
  const build = await files.produce('demo', { release: true, trailer: true })
  const zip = unzipSync(await readFile(join(build.folder, 'game.zip')))
  for (const name of [
    'game.json',
    'index.html',
    'embed.html',
    'trailer.mp4',
    'qa.json',
    'release.json',
    'cover.png',
  ])
    assert(name in zip)
  const info = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream=width,height,nb_frames,duration',
      '-of',
      'json',
      join(build.folder, 'trailer.mp4'),
    ]),
  )
  assert.equal(info.streams[0].nb_frames, '72')
  assert.equal(info.streams[0].width, 720)
  assert.equal(info.streams[0].height, 1280)
  assert.equal((await files.open('demo')).status, 'packaged')
  console.log('Independent proposals, conflict rejection, restore, game archive, 72-frame trailer OK')
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.setDefaultTimeout(11500)
  await p.goto(server.resolvedUrls.local[0])
  const button = (name) => p.getByRole('button', { name, exact: true })
  const app = p.frameLocator('iframe')
  for (const m of Object.values(modes)) {
    await p.getByLabel('搜索玩法').fill(m.name)
    await button(m.name).tap()
    await app.getByRole('heading', { name: m.title, exact: true }).waitFor()
    await app.locator('#play').tap()
    await app.locator('[data-state=play]').waitFor()
    await app.locator('#pause').tap()
    await app.locator('[data-state=paused]').waitFor()
  }
  await button('100 个开局 ↗').tap()
  await p.getByLabel('查找开局').fill('双礁湾')
  await p
    .getByRole('dialog')
    .getByRole('button', { name: /双礁湾/ })
    .tap()
  await app.getByRole('heading', { name: '双礁湾' }).waitFor()
  const [variant] = await Promise.all([p.waitForEvent('download'), button('保存 JSON').tap()])
  const opening = JSON.parse(await readFile(await variant.path(), 'utf8'))
  assert(opening.course.includes(-235))
  await p.getByLabel('搜索玩法').fill('迷宫')
  await button('迷宫寻路').tap()
  await button('项目工坊').tap()
  const dialog = p.getByRole('dialog')
  await button('关卡与剧情').tap()
  await button('应用关卡').tap()
  await dialog.getByText(/已更新/).waitFor()
  await button('绘制素材').tap()
  await dialog.getByRole('button', { name: /格 1 / }).tap()
  await button('应用徽章').tap()
  await button('事件规则').tap()
  await button('添加规则').tap()
  await button('应用规则').tap()
  await button('我的作品').tap()
  await button('保存当前版本').tap()
  await dialog.getByText('本机作品库已更新。').waitFor()
  await button('发布包').tap()
  await button('运行对照测试').tap()
  await dialog.getByText(/完整回放/).waitFor()
  await dialog.getByLabel('布局').selectOption('landscape')
  await dialog.getByLabel('可选地址').fill('https://example.com/game')
  const [download] = await Promise.all([p.waitForEvent('download'), button('下载发布包 ZIP').tap()])
  const browserZip = unzipSync(await readFile(await download.path()))
  const spec = JSON.parse(new TextDecoder().decode(browserZip['game.json']))
  assert.equal(spec.rules[0].value, 5)
  assert.equal(spec.sprite[0][0], '2')
  assert.equal(spec.orientation, 'landscape')
  assert.equal(spec.cta.url, 'https://example.com/game')
  assert.deepEqual(spec.board, boards.maze)
  const local = join(folder, 'site.html')
  await writeFile(local, browserZip['index.html'])
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => errors.push(e.message))
  const { pathToFileURL } = await import('node:url')
  await page.goto(pathToFileURL(local).href)
  await page.locator('#play').click()
  await page.locator('[data-state=play]').waitFor()
  assert.equal(await page.locator('#cta').isVisible(), false)
  assert.deepEqual(errors, [])
  console.log(
    'Production studio · 25 playable templates, mobile editor, assets, trigger, local shelf and ZIP OK',
  )
} finally {
  await browser?.close()
  await server?.close()
  await rm(folder, { recursive: true, force: true })
}
