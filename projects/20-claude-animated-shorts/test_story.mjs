import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { storyboard } from './script.js'
import { checkStory, timeline } from './timeline.js'
import { audioTrack, rate, waveFile, captions } from './sound.js'
import { render } from './render.mjs'
import { audit, probe } from './audit.mjs'
import { assemble } from './assemble.mjs'

const folder = await mkdtemp(join(tmpdir(), 'spring-test-'))
const path = (name) => join(folder, name)
const story = checkStory(JSON.parse(await readFile('examples/spring.json', 'utf8')))
assert.equal(timeline(story).frames, 1344)
const plan = checkStory(storyboard(await readFile('examples/spring.txt', 'utf8')))
assert.equal(plan.shots.length, 14)
assert.equal(plan.cast.length, 4)
assert.equal(story.scenes.length, 5)
assert.equal(captions(story), await readFile('examples/spring.srt', 'utf8'))
assert.equal(checkStory(storyboard('白兔在车站等车。它跑进了雪谷。')).shots.length, 2)
assert.throws(() => checkStory(storyboard('@A 青龙\n小鸟进了温室。')))
assert.throws(() => checkStory({ ...story, cast: story.cast.slice(0, 2) }))
assert.throws(() =>
  checkStory({
    ...story,
    shots: [{ ...story.shots[0], actors: [story.shots[0].actors[0], story.shots[0].actors[0]] }],
  }),
)
const auditReport = await audit(story, 'examples/spring.mp4')
assert.equal(auditReport.audio, 'aac')
assert.equal(auditReport.shots.length, 14)
assert(auditReport.shots.every((s) => !s.review))
console.log('14 shots · 4 cast · 5 scenes · 1344 decoded frames and sample audio match')
const trial = {
  ...story,
  shots: [story.shots[1], story.shots[9]].map((s) => ({ ...s, seconds: 0.5, transition: 'cut' })),
}
const pcm = audioTrack(trial)
assert.equal(pcm.length, rate)
assert.deepEqual(pcm, audioTrack(trial))
assert(pcm.some((x) => x > 0.02))
assert.equal(audioTrack({ ...trial, silent: true }), null)
const wave = path('test.wav')
await writeFile(wave, waveFile(pcm))
let server, browser
try {
  execFileSync(process.execPath, ['draft.mjs', 'examples/spring.txt', path('draft.json')])
  const still = path('still.png')
  await render(trial, still, 144, { still: 6 })
  const image = await readFile(still)
  assert.equal(image.readUInt32BE(16), 144)
  assert.equal(image.readUInt32BE(20), 256)
  const takes = [path('one.mp4'), path('two.mp4')]
  for (let i = 0; i < 2; i++) await render(trial, takes[i], 144, { narration: wave, shot: i + 1 })
  assert.throws(() => assemble(trial, path('invalid.mp4'), [takes[0]]))
  const joined = assemble(trial, path('joined.mp4'), takes)
  assert.equal(joined.frames, 24)
  assert.equal(joined.audio, 'aac')
  assert.equal((await audit(trial, path('joined.mp4'))).shots.length, 2)
  server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const label = (name) => page.getByLabel(name, { exact: true })
  async function download(name) {
    const [result] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      button(name).tap(),
    ])
    return readFile(await result.path())
  }
  await page.goto(server.resolvedUrls.local[0])
  await button('春天的回执').tap()
  await button('镜头 10').tap()
  assert.equal(await label('表演').inputValue(), 'kneel')
  await label('表演').selectOption('wave')
  await button('新角色').tap()
  await label('造型').selectOption('mouse')
  await button('本镜出场').tap()
  await label('起点 X').fill('1.25')
  await label('起点 X').press('Enter')
  await button('布景').tap()
  await button('新场景').tap()
  await label('天气').selectOption('rain')
  await button('＋ 道具').tap()
  await page.locator('.director details summary').tap()
  await label('道具').selectOption('bench')
  await button('摄影').tap()
  await button('侧移').tap()
  await label('转场').selectOption('iris')
  await label('拟音').selectOption('steps')
  const revised = JSON.parse(await download('保存 JSON'))
  assert.equal(revised.shots[9].actors[0].action, 'wave')
  assert.equal(revised.shots[9].actors.at(-1).from[0], 1.25)
  assert.equal(revised.cast.at(-1).kind, 'mouse')
  assert.equal(revised.scenes.at(-1).weather, 'rain')
  assert.equal(revised.scenes.at(-1).props[0].kind, 'bench')
  assert.equal(revised.shots[9].transition, 'iris')
  assert.equal(revised.shots[9].sound, 'steps')
  assert.equal((await download('字幕 SRT')).toString(), captions(revised))
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('写剧本').tap()
  await button('短故事样例').tap()
  await button('生成分镜').tap()
  await page.getByRole('heading', { name: '送花的人' }).waitFor()
  await button('镜头 3').tap()
  await label('选择分镜 JSON').setInputFiles({
    name: 'trial.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(trial)),
  })
  await label('旁白文件').setInputFiles(wave)
  await button('移除旁白').waitFor()
  await button('播放').tap()
  await page.waitForFunction(() => Number(document.querySelector('.scrub input').value) > 0)
  await page.getByRole('button', { name: '播放', exact: true }).waitFor()
  const codecs = await page.evaluate(
    async () =>
      typeof VideoEncoder !== 'undefined' &&
      typeof AudioEncoder !== 'undefined' &&
      (
        await AudioEncoder.isConfigSupported({
          codec: 'opus',
          sampleRate: 48000,
          numberOfChannels: 1,
          bitrate: 96000,
        })
      ).supported &&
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
  if (codecs) {
    const bytes = await download('↓ 导出 MP4')
    await writeFile(path('browser.mp4'), bytes)
    const rendered = probe(path('browser.mp4'))
    assert.equal(rendered.frames, 24)
    assert.equal(rendered.audio, 'opus')
    console.log('Browser MP4 with original Foley and imported voice track verified')
  }
  assert.deepEqual(errors, [])
  console.log('Script drafting, re-render, narration mix, assembly, mobile cast/scene/camera edits OK')
} finally {
  await browser?.close()
  await server?.close()
  await rm(folder, { recursive: true, force: true })
}
