import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { render } from './render.mjs'
import { timeline, sample, checkStory } from './timeline.js'

const script = JSON.parse(await readFile('examples/lighthouse.json', 'utf8'))
const { frames, shots } = timeline(script)
assert.equal(frames, 432)
for (const s of shots) {
  assert.deepEqual(sample(script, s.start).camera, s.from)
  assert.equal(sample(script, s.end - 1).shot.index, s.index)
  assert.equal(sample(script, s.end - 1).star, s.star[1])
}
assert.throws(() => checkStory({ ...script, palette: 'other' }))
assert.throws(() => checkStory({ ...script, shots: [{ ...shots[0], star: [-1, 2] }] }))
const folder = await mkdtemp(join(tmpdir(), 'lamp-test-'))
const trial = { ...script, title: '试映', shots: script.shots.map((s) => ({ ...s, seconds: 0.25 })) }
function inspect(path, width, n) {
  const raw = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_name,width,height,nb_frames,duration',
    '-of',
    'json',
    path,
  ])
  const { streams } = JSON.parse(raw.toString())
  assert.equal(streams.length, 1)
  const [s] = streams
  assert.equal(s.codec_name, 'h264')
  assert.equal(s.width, width)
  assert.equal(s.height, (width * 16) / 9)
  assert.equal(+s.nb_frames, n)
  assert(Math.abs(+s.duration - n / script.fps) < 0.04)
  // Check that every shot has visibly different pixels, not just a valid H.264 stream.
  const decoded = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    path,
    '-vf',
    'scale=18:32',
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    '-',
  ])
  const bytes = 18 * 32 * 3
  const keys = new Set()
  for (let f = 0; f < n; f += n / 6) {
    const image = decoded.subarray(f * bytes, (f + 1) * bytes)
    assert(Math.max(...image) - Math.min(...image) > 50)
    keys.add(image.toString('base64'))
  }
  assert.equal(keys.size, 6)
}
const errors = []
let browser, server
try {
  inspect('examples/lighthouse.mp4', 540, 432)
  const video = join(folder, 'film.mp4')
  await render(trial, video, 144)
  inspect(video, 144, 36)
  const board = join(folder, 'board.png')
  await render(trial, board, 144)
  const png = await readFile(board)
  assert.equal(png.readUInt32BE(16), 432)
  assert.equal(png.readUInt32BE(20), 512)
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('canvas').waitFor()
  await button('播放').click()
  await page.waitForFunction(() => Number(document.querySelector('.scrub input').value) > 2)
  await button('暂停').click()
  await button('镜头 2').press('Enter')
  await page.getByLabel('字幕', { exact: true }).fill('这是一颗小星星。')
  await page.getByLabel('时长', { exact: true }).fill('2.5')
  await page.getByLabel('时长', { exact: true }).press('Enter')
  await page.getByLabel('动作').selectOption('wave')
  await page.getByLabel('场景').selectOption('polar')
  const [download] = await Promise.all([page.waitForEvent('download'), button('保存 JSON').click()])
  const revised = JSON.parse(await readFile(await download.path(), 'utf8'))
  assert.equal(revised.shots[1].caption, '这是一颗小星星。')
  assert.equal(revised.shots[1].seconds, 2.5)
  assert.equal(revised.shots[1].action, 'wave')
  assert.equal(revised.palette, 'polar')
  await page.setViewportSize({ width: 375, height: 812 })
  await button('镜头 3').tap()
  await button('复制').tap()
  await button('镜头 7').waitFor()
  await button('删除').tap()
  await button('镜头 7').waitFor({ state: 'detached' })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const file = page.locator('input[accept=".json"]')
  await file.setInputFiles({
    name: 'trial.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(trial)),
  })
  await page.getByText('试映', { exact: true }).waitFor()
  const [still] = await Promise.all([page.waitForEvent('download'), button('保存当前帧').click()])
  assert.equal((await readFile(await still.path())).readUInt32BE(16), 540)
  const available = await page.evaluate(
    async () =>
      typeof VideoEncoder !== 'undefined' &&
      (
        await VideoEncoder.isConfigSupported({
          codec: 'avc1.42001f',
          width: 540,
          height: 960,
          bitrate: 2400000,
          framerate: 24,
        })
      ).supported,
  )
  if (available) {
    const [movie] = await Promise.all([
      page.waitForEvent('download', { timeout: 90000 }),
      button('↓ 导出 MP4').click(),
    ])
    const path = join(folder, 'web.mp4')
    await movie.saveAs(path)
    inspect(path, 540, 36)
    console.log('Browser WebCodecs MP4 verified')
  } else console.log('Browser AVC unavailable. CLI MP4 verified.')
  assert.deepEqual(errors, [])
  console.log('Timeline, H.264, storyboard, Remotion playback and touch editing OK')
} finally {
  await browser?.close()
  await server?.close()
  await rm(folder, { recursive: true, force: true })
}
