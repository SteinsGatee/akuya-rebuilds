import { build } from './cutplane.mjs'
import assert from 'node:assert/strict'
const { report, files } = await build('units("mm")\nbase = box(8,6,4) | cut(cyl(1,8))', ['glb', 'png', 'svg'])
assert.equal(files.glb.subarray(0, 4).toString(), 'glTF')
assert.equal(files.png.readUInt32BE(16), 840)
assert.match(files.svg.toString(), /8.000/)
assert.equal(report.parts.base.genus, 1)
console.log('Node scene, GLB, SVG dimensions and CPU preview verified')
