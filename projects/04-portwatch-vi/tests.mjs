import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { readFeed, ranking, stage, stages, endpoint, basics } from './src/feed.mjs'
import snapshot from './src/snapshot.json' with { type: 'json' }

const record = {
  id: 'coast',
  tier: 'tracked',
  name: 'Coast',
  repo: 'paper/board-fixture',
  gpu: ['Intel'],
  gta: { loads: 1, boots: 0.5, fps: 0 },
}
const saved = {
  updated: snapshot.updated,
  candidates: snapshot.queue.records.map(row=>({...row,pushedAt:row.updated})),
  flagged:[{id:'copies',count:snapshot.riskCounts.copies},{id:'auto-download-lures',count:snapshot.riskCounts.lures},
    {id:'auto-clone-networks',count:snapshot.riskCounts.networks}],
  efforts: snapshot.rows.map((row) => ({
    ...row,
    assessedAt: row.date,
    readmeChangedAt: row.changed,
    claims:row.claims.map(title=>({milestone:stages.find(([,label])=>label===title)[0]})),
    groundwork:Object.fromEntries(basics.map(([key],i)=>[key,row.foundation[i]])),
    stats:{...row.stats,openIssues:row.stats.issues,pushedAt:row.stats.pushed,commits7d:row.stats.weekly,
      archived:row.stats.state==='archived',missing: ['restricted','missing'].includes(row.stats.state),
      missingStatus:row.stats.state==='restricted'?451:null},
    gta: { ...Object.fromEntries(stages.map(([key], i) => [key, row.marks[i]])), fps: row.fps,stability:row.stability },
  })),
}
const fresh = { updated: '2099-01-01T00:00:00Z', efforts: [record] }
test('normalises stages without inventing missing facts', () => {
  const [row] = readFeed(fresh).rows
  assert.deepEqual(row.marks, [1, 0.5, null, null, null, null])
  assert.equal(stage(row), '加载')
  assert.equal(row.fps, null)
  assert.throws(() => readFeed({ ...fresh, efforts: [record, record] }))
  assert.throws(() => readFeed({ ...fresh, efforts: [] }))
  const filtered = ranking(snapshot.rows, { query: '', gpu: 'NVIDIA', sort: 'frames' })
  assert.ok(filtered.length)
  assert.ok(filtered.every((r, i) => r.gpu.includes('NVIDIA') && (!i || r.fps <= filtered[i - 1].fps)))
})

test('public build works offline, on touch, keyboard and when new data arrives', async (t) => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
  t.after(() => server.close())
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  t.after(() => browser.close())
  for (const width of [1366, 390, 320, 768, 1024]) {
    let reply = null
    const page = await browser.newPage({
      viewport: { width, height: 860 },
      hasTouch: width <= 390,
      reducedMotion: width === 1366 ? 'no-preference' : 'reduce',
    })
    const errors = []
    page.on('pageerror', (event) => errors.push(event.message))
    await page.route(endpoint, (route) =>
      reply ? route.fulfill({ json: reply }) : route.fulfill({ status: 503 }),
    )
    await page.goto(server.resolvedUrls.local[0])
    await page.getByText('刷新失败，保留上次记录').waitFor({ timeout: 5000 })
    reply = saved
    await page.getByRole('button', { name: '刷新数据' }).click()
    await page.getByText('已核对数据源').waitFor({ timeout: 3000 })
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    assert.equal(await overflow(), false, 'overflow at ' + width)
    if (process.env.CAPTURE && (width === 1366 || width === 390)) {
      await page.evaluate(() => document.fonts.ready)
      await page.waitForFunction(
        () =>
          document.querySelector('.sun').getBoundingClientRect().height > 0 &&
          document.querySelector('.lane .ink').getBoundingClientRect().width > 20,
      )
      await page.waitForTimeout(1300)
      await page.screenshot({ path: width === 1366 ? 'examples/board.png' : 'examples/phone.png' })
    }
    const rows = page.locator('.line')
    assert.equal(await rows.count(), snapshot.rows.filter((row) => row.tier === 'tracked').length)
    await page.getByLabel('显卡').selectOption('NVIDIA')
    await page.getByLabel('排序').selectOption('frames')
    await page.getByLabel('查找项目').fill('kelv')
    assert.equal(await rows.count(), 1)
    if (width <= 390) await rows.first().tap()
    else await rows.first().press('Enter')
    assert.equal(await page.locator('.detail li').count(), 6)
    await page.getByLabel('查找项目').fill('xxno-result')
    await page.getByRole('button', { name: '清除筛选' }).click()
    await page.getByRole('button', { name: /观察名单/ }).click()
    assert.equal(await rows.count(), snapshot.rows.filter((row) => row.tier === 'watchlist').length)
    assert.equal(await overflow(), false)
    await page.getByRole('button', { name: /进度榜/ }).click()
    reply = fresh
    await page.getByRole('button', { name: '刷新数据' }).click()
    await page.locator('.line').getByText('Coast', { exact: true }).waitFor({ timeout: 3000 })
    assert.equal(await rows.count(), 1)
    await page.route('https://api.github.com/repos/paper/board-fixture',route=>route.fulfill({status:451}))
    await rows.first().click()
    await page.getByRole('button',{name:'核对仓库状态'}).click()
    await page.getByText(/访问受限 · 451/).waitFor({timeout:3000})
    assert.deepEqual(errors, [])
    await page.close()
  }
})
