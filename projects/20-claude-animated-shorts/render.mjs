import { createServer } from 'vite'
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, link, rm, mkdtemp } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timeline } from './timeline.js'

const root = dirname(fileURLToPath(import.meta.url))

export async function render(story, output, width = 540) {
  const { shots, frames } = timeline(story)
  const ext = extname(output).toLowerCase()
  if (!['.mp4', '.png'].includes(ext)) throw new Error('输出文件请用 .mp4 或 .png 扩展名')
  if (!Number.isInteger(width) || width < 90 || width > 2160 || width % 18 !== 0)
    throw new Error('宽度须为 90–2160 之间 18 的整数倍')
  const sheet = ext === '.png'
  const picks = sheet
    ? shots.map((s) => Math.floor((s.start + s.end - 1) / 2))
    : Array.from({ length: frames }, (_, i) => i)
  const folder = await mkdtemp(join(dirname(output), '.lamp-'))
  const temp = join(folder, 'render' + ext)
  let server, browser, encoder
  try {
    server = await createServer({
      root,
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, hmr: false },
    })
    await server.listen()
    browser = await chromium.launch({
      channel: process.env.CHROME_CHANNEL || 'chrome',
      args: ['--enable-unsafe-swiftshader'],
    })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.goto(new URL('render.html', server.resolvedUrls.local[0]).href)
    await page.waitForFunction(() => typeof window.prepare === 'function', null, { timeout: 12000 })
    await page.evaluate(([story, width]) => window.prepare(story, width), [story, width])
    const cols = Math.min(3, shots.length)
    encoder = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostdin',
        '-loglevel',
        'error',
        '-f',
        'image2pipe',
        '-framerate',
        String(story.fps),
        '-c:v',
        'png',
        '-i',
        'pipe:0',
        ...(sheet
          ? ['-vf', 'tile=' + cols + 'x' + Math.ceil(shots.length / cols), '-frames:v', '1', '-update', '1']
          : [
              '-an',
              '-c:v',
              'libx264',
              '-preset',
              'fast',
              '-crf',
              '22',
              '-pix_fmt',
              'yuv420p',
              '-movflags',
              '+faststart',
            ]),
        temp,
      ],
      { stdio: ['pipe', 'ignore', 'inherit'] },
    )
    let failure
    encoder.stdin.on('error', (e) => {
      failure = e
    })
    const finished = once(encoder, 'close').catch((e) => {
      failure = e
      return [-1]
    })
    for (const f of picks) {
      const result = await page.evaluate((index) => window.shot(index), f)
      if (errors.length) throw new Error(errors.join('\n'))
      if (failure) throw failure
      if (!encoder.stdin.write(Buffer.from(result, 'base64')))
        await Promise.race([once(encoder.stdin, 'drain'), finished])
      if (!sheet && f % story.fps === 0) console.log('绘制帧', f + 1, '/', frames)
    }
    encoder.stdin.end()
    const [code] = await finished
    if (failure) throw failure
    if (code !== 0) throw new Error('FFmpeg 导出失败')
    await link(temp, output)
    console.log(output, sheet ? shots.length + ' 个镜头' : frames + ' 帧')
  } finally {
    encoder?.kill()
    await browser?.close()
    await server?.close()
    await rm(folder, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, output, width] = process.argv.slice(2)
  try {
    if (!file || !output) throw new Error('用法  node render.mjs 分镜.json 输出.mp4 [宽度]')
    await render(JSON.parse(await readFile(file, 'utf8')), output, width === undefined ? 540 : Number(width))
  } catch (e) {
    console.error(e.code === 'EEXIST' ? '输出文件已存在，请换一个名字。' : e.message)
    process.exitCode = 1
  }
}
