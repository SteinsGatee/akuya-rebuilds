import { chromium } from 'playwright'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { playable } from './portable.js'
import { inspectBuild } from './publish.js'

import { reference, validateReplay } from './routes.js'
import { simulate } from './simulation.js'
export async function verify(spec, engine, { trailer = false, events } = {}) {
  const html = playable(spec, engine)
  const report = inspectBuild(spec, html)
  if (report.flags.length) throw new Error(report.flags.join('，'))
  const plan = events || reference(spec)
  validateReplay(plan)
  report.balance = simulate(spec, plan)
  const folder = await mkdtemp(join(tmpdir(), 'lode-verify-'))
  const file = join(folder, 'index.html')
  const viewport =
    spec.orientation === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1280 }
  const assets = {}
  let browser
  try {
    await writeFile(file, html)
    browser = await chromium.launch({
      channel: process.env.CHROME_CHANNEL || 'chrome',
      args: ['--enable-unsafe-swiftshader'],
    })
    const page = await browser.newPage({ viewport, offline: true, hasTouch: true, reducedMotion: 'reduce' })
    page.setDefaultTimeout(8000)
    const issues = []
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('requestfailed', (req) => issues.push(req.url()))
    const start = Date.now()
    await page.clock.install({ time: start })
    await page.clock.pauseAt(start + 5000)
    await page.goto(pathToFileURL(file).href)
    await page.locator('[data-state=ready]').waitFor()
    assets['cover.png'] = await page.screenshot()
    await page.locator('#play').click()
    const box = await page.locator('canvas').boundingBox()
    let next = 0
    const ticks = trailer ? 72 : 50
    const duration = trailer ? 6000 : Math.min(6000, Math.max(2000, (plan.at(-1)?.[0] || 0) * 1000 + 500))
    let elapsed = 0
    const seen = new Set()
    for (let i = 0; i < ticks; i++) {
      const t = Math.round((i * duration) / ticks)
      await page.clock.runFor(t - elapsed)
      elapsed = t
      while (next < plan.length && plan[next][0] * 1000 <= t) {
        const [, key, y] = plan[next++]
        if ((await page.locator('#stage').getAttribute('data-state')) !== 'play') break
        if (key === 'Hint') await page.locator('#hint').click()
        else if (typeof key === 'string') await page.keyboard.press(key)
        else await page.touchscreen.tap(box.x + (key * box.width) / 420, box.y + (y * box.height) / 640)
      }
      if (i % 5 === 0) seen.add(await page.locator('#time').textContent())
      if (trailer) {
        const bytes = await page.screenshot({ type: 'jpeg', quality: 88 })
        await writeFile(join(folder, 'take-' + String(i).padStart(3, '0') + '.jpg'), bytes)
      }
    }
    const result = await page.locator('#stage').getAttribute('data-state')
    if (result === 'play' && seen.size < 2) issues.push('游戏倒计时没有前进')
    if (!['play', 'won', 'lost'].includes(result)) issues.push('运行状态异常 ' + result)
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) issues.push('页面溢出')
    if (issues.length) throw new Error(issues.join('，'))
    report.replay = {
      ticks,
      actions: next,
      result,
      viewport,
      observed: await page.locator('#score').textContent(),
    }
    if (trailer) {
      const movie = join(folder, 'trailer.mp4')
      execFileSync('ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-framerate',
        '12',
        '-i',
        join(folder, 'take-%03d.jpg'),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'fast',
        '-crf',
        '21',
        '-movflags',
        '+faststart',
        movie,
      ])
      assets['trailer.mp4'] = await readFile(movie)
    }
    assets['qa.json'] = Buffer.from(JSON.stringify(report, null, 2))
    return { assets, report }
  } finally {
    await browser?.close()
    await rm(folder, { recursive: true, force: true })
  }
}
