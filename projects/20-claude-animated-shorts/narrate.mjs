/** Build a timed, local preview narration using macOS's installed speech synthesizer. */
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { timeline } from './timeline.js'
import { rate, waveFile } from './sound.js'

async function narrate(source, target, voice) {
  if (!source || !target) throw new Error('用法  node narrate.mjs 分镜.json 旁白.wav [本机语音名]')
  if (process.platform !== 'darwin') throw new Error('本命令使用 macOS say。其他系统可直接提供录好的旁白。')
  const story = JSON.parse(await readFile(source, 'utf8'))
  const { frames, shots } = timeline(story)
  const audio = new Float32Array(Math.round((frames * rate) / story.fps))
  const folder = await mkdtemp(join(tmpdir(), 'speech-take-'))
  try {
    for (const shot of shots) {
      if (!shot.caption) continue
      const text = join(folder, 'line.txt'),
        sample = join(folder, 'line.aiff')
      await writeFile(text, shot.caption, 'utf8')
      execFileSync('say', ['-v', voice, '-r', '215', '-f', text, '-o', sample])
      const secs = (shot.end - shot.start) / story.fps
      const padding = Math.min(0.18, secs * 0.05)
      const start = Math.round((shot.start / story.fps + padding) * rate)
      const duration = Number(
        execFileSync(
          'ffprobe',
          ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', sample],
          { encoding: 'utf8' },
        ),
      )
      const speed = Math.max(1, duration / (secs - 2 * padding))
      if (speed > 1.45) throw new Error('第 ' + (shot.index + 1) + ' 镜对白过长。请缩短台词或增加时长。')
      const raw = execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-i',
          sample,
          '-af',
          'atempo=' + speed,
          '-ar',
          String(rate),
          '-ac',
          '1',
          '-f',
          'f32le',
          '-',
        ],
        { maxBuffer: rate * 60 * 4 },
      )
      const words = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
      audio.set(words.subarray(0, Math.round(rate * (secs - padding))), start)
    }
    await writeFile(target, waveFile(audio), { flag: 'wx' })
    console.log(target, shots.length + ' 段对白')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
const [file, out, voice = 'Tingting'] = process.argv.slice(2)
try {
  await narrate(file, out, voice)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
