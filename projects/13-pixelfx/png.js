// Node-only transparent PNG output. Each row uses PNG filter type 0.
import { crc32, deflateSync } from 'node:zlib'

function u32(value) {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32BE(value)
  return buffer
}
function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data])
  return Buffer.concat([u32(data.length), bytes, u32(crc32(bytes))])
}
export function png({ width, height, pixels }) {
  const rows = []
  for (let y = 0; y < height; y++) {
    rows.push(Buffer.of(0), Buffer.from(pixels.buffer, pixels.byteOffset + y * width * 4, width * 4))
  }
  return Buffer.concat([
    Buffer.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', Buffer.concat([u32(width), u32(height), Buffer.of(8, 6, 0, 0, 0)])),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
