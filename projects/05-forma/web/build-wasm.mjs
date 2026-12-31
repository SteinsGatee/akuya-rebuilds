// Rust includes source locations in panic strings, even with release symbols stripped.
// Remap both the workspace and the crate cache before embedding this module in HTML.
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const home = homedir()
const cargo = resolve(process.env.CARGO_HOME || join(home, '.cargo'))
const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ||
  process.env.RUSTFLAGS?.split(/\s+/).filter(Boolean) || []
const roots = new Set()
for (const [root, name] of [[home, '/home'], [cargo, '/cargo'], [process.cwd(), '/cutplane']]) {
  for (const path of new Set([root, realpathSync(root)])) {
    flags.push('--remap-path-prefix=' + path + '=' + name)
    roots.add(path)
  }
}

const target = 'wasm32-unknown-unknown'
execFileSync('cargo', ['build', '--locked', '--lib', '--target', target, '--release'], {
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
  stdio: 'inherit',
})
const binary = readFileSync(join('target', target, 'release', 'cutplane.wasm'))
if ([...roots].some(root => binary.includes(root))) throw new Error('Local path in the WASM output')
