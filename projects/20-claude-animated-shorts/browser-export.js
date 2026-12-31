import { audioTrack, browserBuffer, rate } from './sound.js'
import {
  BufferTarget,
  CanvasSource,
  Output,
  Mp4OutputFormat,
  Quality,
  canEncodeVideo,
  canEncodeAudio,
  AudioBufferSource,
} from 'mediabunny'
import { timeline } from './timeline.js'
import { createStage } from './stage.js'

export async function encode(story, onProgress, signal, voice) {
  const width = 540,
    height = 960
  if (!(await canEncodeVideo('avc', { width, height })))
    throw new Error('当前浏览器没有 H.264 编码器。下载分镜 JSON 后，用 README 中的命令导出 MP4。')
  const { frames } = timeline(story)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const track = audioTrack(story, voice)
  if (track && !(await canEncodeAudio('opus', { sampleRate: rate, numberOfChannels: 1 })))
    throw new Error('此浏览器不能编码 Opus 音轨。可在工作台选择静音，或用命令行导出含声音的成片。')
  const stage = createStage(canvas, story)
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const source = new CanvasSource(canvas, { codec: 'avc', quality: new Quality({ bitrate: 2400000 }) })
  output.addVideoTrack(source, { frameRate: story.fps })
  const sound = track
    ? new AudioBufferSource({ codec: 'opus', quality: new Quality({ bitrate: 96000 }) })
    : null
  if (sound) output.addAudioTrack(sound)
  try {
    await output.start()
    if (sound) {
      await sound.add(browserBuffer(track))
      sound.close()
    }
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted()
      stage.draw(i)
      await source.add(i / story.fps, 1 / story.fps)
      if (i % 4 === 0) {
        onProgress(Math.round((100 * i) / frames))
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    source.close()
    await output.finalize()
    return new Blob([target.buffer], { type: 'video/mp4' })
  } catch (error) {
    await output.cancel()
    throw error
  } finally {
    stage.dispose()
  }
}
