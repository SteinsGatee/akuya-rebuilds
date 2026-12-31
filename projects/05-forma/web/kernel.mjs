import { encodeMesh } from './mesh-formats.mjs'

const encode = new TextEncoder()
const decode = new TextDecoder()
const formats = ['mesh', 'stl', 'obj', 'png']

export async function createKernel(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const core = instance.exports
  function build(recipe, format = 'mesh', color) {
    if (format === 'glb' || format === '3mf') return encodeMesh(build(recipe), format, color)
    const id = formats.indexOf(format)
    if (id < 0) throw Error('Unknown export format ' + format)
    const data = encode.encode(typeof recipe === 'string' ? recipe : JSON.stringify(recipe))
    const start = core.prepare(data.length)
    new Uint8Array(core.memory.buffer, start, data.length).set(data)
    const size = core.compute(id)
    const result = new Uint8Array(core.memory.buffer, core.result_pointer(), Math.abs(size)).slice()
    if (size < 0) throw Error(decode.decode(result))
    return id === 0 ? JSON.parse(decode.decode(result)) : result
  }
  return { build }
}
