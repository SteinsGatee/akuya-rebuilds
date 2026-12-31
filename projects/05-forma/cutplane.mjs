/** Node entry point. Reuse the same interpreter, validators and CPU renderer. */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const program = fileURLToPath(new URL('./studio.py', import.meta.url))
export async function build(code, formats = ['glb', 'png'], { scene = false } = {}) {
  if (!formats.length || formats.some((f) => !/^[a-z0-9]+$/.test(f))) throw new Error('Expected format names')
  const directory = await mkdtemp(join(tmpdir(), 'cutplane-'))
  const args = [program, 'eval', '--root', directory, '--out', formats.map((k) => 'model.' + k).join(',')]
  if (scene) args.push('--scene')
  try {
    const report = await new Promise((resolve, reject) => {
      const proc = spawn('python3', args)
      let out = '',
        log = ''
      proc.on('error', reject)
      proc.stdout.on('data', (v) => (out += v))
      proc.stderr.on('data', (v) => (log += v))
      proc.on('close', (status) => {
        if (status !== 0) {
          reject(new Error(log.trim() || 'Cutplane failed'))
          return
        }
        try {
          resolve(JSON.parse(out))
        } catch (error) {
          reject(error)
        }
      })
      proc.stdin.end(code)
    })
    const files = Object.fromEntries(
      await Promise.all(formats.map(async (key) => [key, await readFile(join(directory, 'model.' + key))])),
    )
    return { report, files }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
export async function exportMesh(code, format = 'glb', options) {
  return (await build(code, [format], options)).files[format]
}
export async function renderPng(code, options) {
  return exportMesh(code, 'png', options)
}
