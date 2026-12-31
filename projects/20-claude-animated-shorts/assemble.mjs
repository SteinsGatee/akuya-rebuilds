import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { timeline } from './timeline.js'
import { probe } from './audit.mjs'

export function assemble(story, output, files) {
  const { shots } = timeline(story)
  if (files.length !== shots.length) throw new Error('请按镜头顺序为每镜指定一个文件。')
  const clips = files.map((file) => probe(file))
  const audio = Boolean(clips[0].audio)
  const chain = []
  clips.forEach((info, i) => {
    if (info.frames !== shots[i].end - shots[i].start || info.fps !== story.fps)
      throw new Error('第 ' + (i + 1) + ' 镜时长或帧率不匹配。')
    if (info.width !== clips[0].width || info.height !== clips[0].height || Boolean(info.audio) !== audio)
      throw new Error('各镜尺寸和音轨数量需一致。')
    chain.push('[' + i + ':v]setpts=PTS-STARTPTS[v' + i + ']')
    if (audio)
      chain.push(
        '[' + i + ':a]atrim=duration=' + info.frames / story.fps + ',asetpts=PTS-STARTPTS[a' + i + ']',
      )
  })
  const streams = clips.map((_, i) => '[v' + i + ']' + (audio ? '[a' + i + ']' : '')).join('')
  chain.push(
    streams + 'concat=n=' + clips.length + ':v=1:a=' + (audio ? 1 : 0) + '[video]' + (audio ? '[sound]' : ''),
  )
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-nostdin',
    '-n',
    ...files.flatMap((path) => ['-i', path]),
    '-filter_complex',
    chain.join(';'),
    '-map',
    '[video]',
    ...(audio ? ['-map', '[sound]', '-c:a', 'aac', '-b:a', '96k'] : []),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    '20',
    '-movflags',
    '+faststart',
    output,
  ])
  return probe(output)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [script, file, ...takes] = process.argv.slice(2)
    console.log(assemble(JSON.parse(await readFile(script, 'utf8')), file, takes))
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
