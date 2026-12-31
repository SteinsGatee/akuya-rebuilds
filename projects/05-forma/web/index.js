import { createKernel } from './kernel.mjs'
import source from '../target/wasm32-unknown-unknown/release/cutplane.wasm?url'

export async function openKernel() {
  const bytes = source.startsWith('data:')
    ? Uint8Array.from(atob(source.split(',')[1]), (c) => c.charCodeAt(0))
    : new Uint8Array(await (await fetch(source)).arrayBuffer())
  return createKernel(bytes)
}
