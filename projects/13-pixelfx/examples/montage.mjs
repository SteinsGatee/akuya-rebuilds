import { writeFile } from 'node:fs/promises'
import { catalog, frame } from '../index.js'
import { png } from '../png.js'

const all = process.argv.includes('--all')
const effects = all
  ? catalog().map((f) => f.id)
  : [
      'hearth',
      'planet',
      'moth',
      'katana',
      'thunder',
      'gate',
      'fishjump',
      'boom',
      'ruby',
      'fountain',
      'sprout',
      'jelly',
      'starry',
      'caster',
      'coin',
      'crescent',
      'ufo',
      'tide',
      'shield',
      'pinwheel',
      'flurry',
      'cactus',
      'key',
      'whale',
    ]
const columns = all ? 16 : 8
const scale = all ? 2 : 3
const width = columns * 48 * scale
const height = Math.ceil(effects.length / columns) * 48 * scale
const pixels = new Uint8Array(width * height * 4)
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const shade = (Math.floor(x / (48 * scale)) + Math.floor(y / (48 * scale))) % 2
    pixels.set(shade ? [29, 28, 51, 255] : [23, 22, 44, 255], (y * width + x) * 4)
  }
}
effects.forEach((id, i) => {
  const src = frame(id, Number(process.argv[2]) || 8)
  const x0 = (i % columns) * 48 * scale,
    y0 = Math.floor(i / columns) * 48 * scale
  for (let y = 0; y < 48 * scale; y++)
    for (let x = 0; x < 48 * scale; x++) {
      const p = (Math.floor(y / scale) * 48 + Math.floor(x / scale)) * 4
      if (src[p + 3]) pixels.set(src.subarray(p, p + 4), ((y0 + y) * width + x0 + x) * 4)
    }
})
await writeFile(process.argv[3] || 'examples/montage.png', png({ width, height, pixels }))
