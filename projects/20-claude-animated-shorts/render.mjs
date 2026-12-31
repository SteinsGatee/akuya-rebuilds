import { createServer } from 'vite'
import { chromium } from 'playwright'
import { spawn, execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { audioTrack, rate, waveFile } from './sound.js'
import { once } from 'node:events'
import { readFile, writeFile, link, rm, mkdtemp } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timeline } from './timeline.js'

const root = dirname(fileURLToPath(import.meta.url))

export async function render(story, output, width = 540, options = {}) {
  const { shots, frames } = timeline(story)
  const ext = extname(output).toLowerCase()
  if (!['.mp4', '.png'].includes(ext)) throw new Error('输出文件请用 .mp4 或 .png 扩展名')
  if (!Number.isInteger(width) || width < 90 || width > 2160 || width % 18 !== 0)
    throw new Error('宽度须为 90–2160 之间 18 的整数倍')
  const sheet = ext === '.png'
  const selected = options.shot === undefined ? shots : [shots[Number(options.shot) - 1]]
  if (!selected[0]) throw new Error('镜头编号超出范围')
  const first = selected[0].start,
    last = selected.at(-1).end
  const still = options.still === undefined ? null : Number(options.still)
  if (still !== null && (!sheet || !Number.isInteger(still) || still < first || still >= last))
    throw new Error('指定的单帧必须在选定镜头内，并使用 PNG 输出')
  const samples = options.edges ? [0.1, 0.5, 0.9] : [0.5]
  const picks = sheet
    ? still !== null
      ? [still]
      : selected.flatMap((s) => samples.map((p) => s.start + Math.floor((s.end - s.start - 1) * p)))
    : Array.from({ length: last - first }, (_, i) => i + first)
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
    const cols = Math.min(3, picks.length)
    const extra = []
    if (!sheet && !options.silent) {
      let voice
      if (options.narration) {
        const raw = execFileSync(
          'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            '-i',
            options.narration,
            '-vn',
            '-t',
            String(frames / story.fps),
            '-ac',
            '1',
            '-ar',
            String(rate),
            '-f',
            'f32le',
            'pipe:1',
          ],
          { maxBuffer: Math.ceil((frames / story.fps) * rate * 4) + 65536 },
        )
        voice = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
      }
      const track = audioTrack(story, voice)
      if (track) {
        const wav = join(folder, 'mix.wav')
        await writeFile(
          wav,
          waveFile(
            track.subarray(Math.round((first * rate) / story.fps), Math.round((last * rate) / story.fps)),
          ),
        )
        extra.push('-i', wav, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '96k')
      }
    }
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
        ...extra,
        ...(sheet
          ? ['-vf', 'tile=' + cols + 'x' + Math.ceil(picks.length / cols), '-frames:v', '1', '-update', '1']
          : [
              ...(extra.length ? [] : ['-an']),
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
      if (!sheet && f % (story.fps * 4) === 0) console.log('绘制帧', f - first + 1, '/', picks.length)
    }
    encoder.stdin.end()
    const [code] = await finished
    if (failure) throw failure
    if (code !== 0) throw new Error('FFmpeg 导出失败')
    await link(temp, output)
    console.log(output, picks.length + (sheet ? ' 张静帧' : ' 帧'))
  } finally {
    encoder?.kill()
    await browser?.close()
    await server?.close()
    await rm(folder, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {
    positionals: [file, output, width],
    values,
  } = parseArgs({
    allowPositionals: true,
    options: {
      narration: { type: 'string' },
      silent: { type: 'boolean' },
      shot: { type: 'string' },
      edges: { type: 'boolean' },
      still: { type: 'string' },
    },
  })
  try {
    if (!file || !output) throw new Error('用法  node render.mjs 分镜.json 输出.mp4 [宽度]')
    await render(
      JSON.parse(await readFile(file, 'utf8')),
      output,
      width === undefined ? 540 : Number(width),
      values,
    )
  } catch (e) {
    console.error(e.code === 'EEXIST' ? '输出文件已存在，请换一个名字。' : e.message)
    process.exitCode = 1
  }
}
