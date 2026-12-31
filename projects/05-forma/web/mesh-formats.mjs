import { strToU8, zipSync } from 'fflate'

// glTF uses metres and a Y-up frame. Preserve the indexed topology and handedness.
function glb({ points, faces }, color) {
  const position = new Float32Array(points.length * 3)
  const triangles = new Uint32Array(faces.flat())
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (const [i, [x, y, z]] of points.entries()) {
    position.set([x / 1000, z / 1000, -y / 1000], i * 3)
    for (let j = 0; j < 3; j++) {
      const v = position[i * 3 + j]
      low[j] = Math.min(low[j], v)
      high[j] = Math.max(high[j], v)
    }
  }
  const rgb = color
    .slice(1)
    .match(/../g)
    .map((hex) => {
      const v = parseInt(hex, 16) / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
  const length = position.byteLength + triangles.byteLength
  const metadata = {
    asset: { version: '2.0', generator: 'Cutplane' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [
      { pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], roughnessFactor: 0.36, metallicFactor: 0.37 } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: points.length, type: 'VEC3', min: low, max: high },
      { bufferView: 1, componentType: 5125, count: triangles.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: position.byteLength, target: 34962 },
      { buffer: 0, byteOffset: position.byteLength, byteLength: triangles.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: length }],
  }
  const json = strToU8(JSON.stringify(metadata))
  const padded = Math.ceil(json.length / 4) * 4
  const out = new Uint8Array(28 + padded + length)
  const header = new DataView(out.buffer)
  const set = (offset, word) => header.setUint32(offset, word, true)
  set(0, 0x46546c67)
  set(4, 2)
  set(8, out.length)
  set(12, padded)
  set(16, 0x4e4f534a)
  out.fill(32, 20, 20 + padded)
  out.set(json, 20)
  set(20 + padded, length)
  set(24 + padded, 0x004e4942)
  out.set(new Uint8Array(position.buffer), 28 + padded)
  out.set(new Uint8Array(triangles.buffer), 28 + padded + position.byteLength)
  return out
}

// 3MF's build coordinates are millimetres with Z up, just like our kernel.
function threeMF({ points, faces }, color) {
  const vertices = points.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')
  const triangles = faces.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')
  const types =
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
  const rels =
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Target="/3D/3dmodel.model" Id="root" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
  const model = `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
    <resources><basematerials id="1"><base name="Cutplane" displaycolor="${color.toUpperCase()}FF"/></basematerials>
    <object id="2" type="model" pid="1" pindex="0"><mesh>
    <vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object></resources>
    <build><item objectid="2"/></build></model>`
  return zipSync(
    {
      '[Content_Types].xml': strToU8(types),
      '_rels/.rels': strToU8(rels),
      '3D/3dmodel.model': strToU8(model),
    },
    { mtime: new Date(2026, 11, 31) },
  )
}

export function encodeMesh(geometry, format, color = '#297ba2') {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw Error('Expected a six-digit hex color')
  if (format === 'glb') return glb(geometry, color)
  if (format === '3mf') return threeMF(geometry, color)
  throw Error('Unknown mesh format')
}
