/** Check a finished file against the timeline and flag shots with little visible motion. */
import { spawn, execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { timeline } from './timeline.js'

export function probe(file) {
  const { streams } = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,codec_name,nb_frames,width,height,duration,avg_frame_rate',
        '-of',
        'json',
        file,
      ],
      { encoding: 'utf8' },
    ),
  )
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  if (!video) throw new Error('文件中没有视频轨道')
  const [n, d] = video.avg_frame_rate.split('/').map(Number)
  return {
    width: video.width,
    height: video.height,
    codec: video.codec_name,
    seconds: +video.duration,
    fps: n / d,
    frames: +video.nb_frames,
    audio: audio?.codec_name || null,
    audioSeconds: audio ? +audio.duration : null,
  }
}

export async function audit(story, file) {
  const { frames, shots } = timeline(story)
  const info = probe(file)
  if (
    info.frames !== frames ||
    Math.abs(info.fps - story.fps) > 0.01 ||
    Math.abs(info.seconds - frames / story.fps) > 0.06
  )
    throw new Error('成片的帧数、帧率或时间与分镜表不匹配')
  if (info.width * 16 !== info.height * 9) throw new Error('画面比例不是 9∶16')
  if (info.audio && Math.abs(info.audioSeconds - info.seconds) > 0.1) throw new Error('音画长度差大于 0.1 秒')
  if (!info.audio && !story.silent && shots.some((s) => s.sound && s.sound !== 'none'))
    throw new Error('分镜含拟音，成片缺少音轨')
  const bytes = 24 * 42
  const proc = spawn(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-i',
      file,
      '-an',
      '-vf',
      'scale=24:42',
      '-pix_fmt',
      'gray',
      '-f',
      'rawvideo',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const exited = new Promise((done, reject) => {
    proc.on('error', reject)
    proc.on('close', done)
  })
  const results = shots.map((s) => ({
    shot: s.index + 1,
    frames: s.end - s.start,
    still: 0,
    flat: 0,
    delta: 0,
  }))
  let buffer = Buffer.alloc(0),
    index = 0,
    shot = 0,
    previous
  for await (const block of proc.stdout) {
    buffer = Buffer.concat([buffer, block])
    while (buffer.length >= bytes) {
      const current = buffer.subarray(0, bytes)
      buffer = buffer.subarray(bytes)
      if (index === shots[shot].end) {
        shot++
        previous = null
      }
      const row = results[shot]
      let d = 0,
        low = 255,
        high = 0
      for (let i = 0; i < bytes; i++) {
        if (previous) d += Math.abs(previous[i] - current[i])
        low = Math.min(low, current[i])
        high = Math.max(high, current[i])
      }
      if (high - low < 9) row.flat++
      if (previous && d < bytes * 0.06) row.still++
      row.delta += d / bytes
      previous = current
      index++
    }
  }
  if ((await exited) || index !== frames) throw new Error('解码未完整读到每一帧')
  for (const result of results) {
    result.delta = +(result.delta / Math.max(1, result.frames - 1)).toFixed(3)
    result.review = result.still > result.frames * 0.85 || result.flat > result.frames * 0.3
  }
  return { ...info, shots: results }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [source, file] = process.argv.slice(2)
    const result = await audit(JSON.parse(await readFile(source, 'utf8')), file)
    console.log(JSON.stringify(result, null, 2))
    if (result.shots.some((s) => s.review)) process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
