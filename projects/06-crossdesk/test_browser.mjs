import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  for (const width of [1280, 390]) {
    const proc = spawn('python3', ['-u', 'share.py', '--demo', '--control', '--port', '0'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    try {
      const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]()
      const url = (await lines.next()).value
      const code = (await lines.next()).value.split(' ')[1]
      const page = await browser.newPage({
        viewport: { width, height: 840 },
        hasTouch: width === 390,
        reducedMotion: width === 390 ? 'reduce' : 'no-preference',
      })
      page.setDefaultTimeout(6000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(url)
      const input = page.getByLabel('一次性连接码')
      const button = (name) => page.getByRole('button', { name })
      await input.fill('invalid')
      await button('请求连接').click()
      await page.getByText(/连接码不对/).waitFor()
      await input.fill(code)
      await button('请求连接').click()
      const screen = page.getByAltText('共享桌面')
      await screen.waitFor()
      await page.waitForFunction(() => document.querySelector('img')?.naturalWidth === 1024)
      if (width === 390) await screen.tap()
      else await screen.click()
      await page.getByText('练习点击 1 次').waitFor()
      await page.keyboard.type('Hello')
      await page.keyboard.press('Escape')
      await button('切换只读').click()
      await screen.click()
      await button('恢复控制').click()
      await screen.click()
      await page.getByText('练习点击 2 次').waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (process.env.CAPTURE && width === 1280) {
        await page.waitForTimeout(300)
        await page.screenshot({ path: 'examples/practice.png' })
      }
      await button('结束共享').click()
      await page.getByText('本次共享已结束。').waitFor()
      assert.deepEqual(errors, [])
      await page.close()
      console.log(width, 'pair, control, switch to read-only, resume, disconnect OK')
    } finally {
      proc.kill()
    }
  }
} finally {
  await browser.close()
}
