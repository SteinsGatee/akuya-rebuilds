// Original, non-musical Foley. One shared sample clock for the preview and both exporters.
import { timeline, clamp } from './timeline.js'
export const rate = 48000

export function audioTrack(story, voice) {
  const { shots, frames } = timeline(story)
  if (story.silent || (!voice && !shots.some((s) => s.sound && s.sound !== 'none'))) return null
  const output = new Float32Array(Math.round((frames * rate) / story.fps))
  let seed = 7863
  const noise = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2147483648 - 1
  }
  for (const shot of shots) {
    const start = Math.round((shot.start * rate) / story.fps)
    const end = Math.round((shot.end * rate) / story.fps)
    const duration = (end - start) / rate
    // Slightly different envelopes and noise filters for each material.
    function rustle(at, seconds, volume, cutoff, attack = 0.01, texture = 0) {
      let low = 0,
        body = 0
      const offset = start + Math.round(at * rate),
        limit = Math.min(end, offset + Math.round(seconds * rate))
      for (let j = offset; j < limit; j++) {
        const t = (j - offset) / rate,
          p = (j - offset) / (limit - offset)
        low += cutoff * (noise() - low)
        body += 0.024 * (low - body)
        const fade = clamp(t / attack) * (1 - p) ** 1.5
        const gust = 1 + texture * Math.sin(11 * t + 2 * Math.sin(3 * t))
        output[j] += volume * (low - 0.45 * body) * fade * gust
      }
    }
    switch (shot.sound) {
      case 'wind':
        rustle(0, duration, 1.8, 0.006, 0.56, 0.58)
        rustle(duration * 0.31, duration * 0.66, 0.47, 0.034, 0.55, 0.3)
        break
      case 'crowd':
        rustle(0, duration, 0.63, 0.017, 0.28, 0.41)
        for (let i = 0; i < 15; i++) rustle(Math.abs(noise()) * duration, 0.2, 0.13, 0.22, 0.04)
        break
      case 'steps':
        for (let t = 0.12; t < duration; t += 0.36 + 0.035 * noise()) {
          rustle(t, 0.17, 0.74, 0.062, 0.008)
          rustle(t + 0.025, 0.145, 0.29, 0.43, 0.027)
        }
        break
      case 'door':
        rustle(0.25, 0.13, 1.32, 0.1, 0.002)
        rustle(0.32, 1.49, 0.65, 0.065, 0.42, 0.6)
        rustle(Math.min(1.66, duration * 0.79), 0.33, 1.51, 0.037, 0.006)
        break
      case 'steam':
        rustle(0.1, duration * 0.89, 0.4, 0.51, 0.17, 0.18)
        rustle(0.2, duration * 0.95, 0.7, 0.041, 0.35)
        break
      case 'paper':
        for (const r of [0.16, 0.32, 0.61]) {
          rustle(r * duration, 0.38, 0.32, 0.68, 0.064, 0.35)
          rustle(r * duration + 0.057, 0.085, 0.19, 0.92, 0.003)
        }
        break
      case 'train':
        rustle(0, duration, 1.36, 0.012, 0.28, 0.44)
        for (let t = 0.13; t < duration; t += 0.56) {
          rustle(t, 0.23, 0.92, 0.052, 0.003)
          rustle(t + 0.126, 0.19, 0.55, 0.089, 0.01)
        }
        break
      case 'water':
        rustle(0.25, duration * 0.79, 0.21, 0.25, 0.25, 0.42)
        for (let t = 0.12; t < duration * 0.81; t += 0.085 + 0.044 * noise())
          rustle(t, 0.096, 0.33, 0.26, 0.007)
        break
    }
  }
  let envelope = 0
  for (let i = 0; i < output.length; i++) {
    const spoken = voice?.[i] || 0
    envelope = Math.max(Math.abs(spoken), envelope * 0.99965)
    const duck = 1 - 0.78 * clamp(8 * envelope)
    output[i] = Math.tanh(output[i] * duck + 0.92 * spoken)
  }
  return output
}
export function waveFile(samples) {
  const data = new ArrayBuffer(44 + 2 * samples.length)
  const view = new DataView(data)
  const tag = (position, text) => [...text].forEach((c, i) => view.setUint8(position + i, c.charCodeAt(0)))
  const i32 = (position, n) => view.setUint32(position, n, true)
  const i16 = (position, n) => view.setInt16(position, n, true)
  tag(0, 'RIFF')
  i32(4, data.byteLength - 8)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  i32(16, 16)
  i16(20, 1)
  i16(22, 1)
  i32(24, rate)
  i32(28, rate * 2)
  i16(32, 2)
  i16(34, 16)
  tag(36, 'data')
  i32(40, samples.length * 2)
  samples.forEach((v, i) => i16(44 + i * 2, Math.round(Math.min(1, Math.max(-1, v)) * 32767)))
  return new Uint8Array(data)
}
export function browserBuffer(samples) {
  const buffer = new AudioBuffer({ numberOfChannels: 1, length: samples.length, sampleRate: rate })
  buffer.copyToChannel(samples, 0)
  return buffer
}

function stamp(seconds) {
  const ms = Math.round(seconds * 1000),
    two = (n) => String(n).padStart(2, '0')
  return (
    two(Math.floor(ms / 3600000)) +
    ':' +
    two(Math.floor(ms / 60000) % 60) +
    ':' +
    two(Math.floor(ms / 1000) % 60) +
    ',' +
    String(ms % 1000).padStart(3, '0')
  )
}
export function captions(story) {
  return timeline(story)
    .shots.filter((s) => s.caption)
    .map(
      (s, i) =>
        i +
        1 +
        '\n' +
        stamp(s.start / story.fps) +
        ' --> ' +
        stamp(s.end / story.fps) +
        '\n' +
        s.caption +
        '\n',
    )
    .join('\n')
}
