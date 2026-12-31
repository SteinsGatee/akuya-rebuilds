import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createKernel } from './web/kernel.mjs'

const wasm = await readFile('target/wasm32-unknown-unknown/release/cutplane.wasm')
const core = await createKernel(wasm)
const tmp = await mkdtemp(join(tmpdir(), 'cutplane-test-'))
const native = process.env.CUTPLANE_BIN || 'target/debug/cutplane'
for (const name of ['hub', 'clip']) {
  const source = 'examples/' + name + '.json'
  const recipe = JSON.parse(await readFile(source, 'utf8'))
  const answer = JSON.parse(execFileSync(native, ['build', source, join(tmp, name)], { encoding: 'utf8' }))
  const m = core.build(recipe)
  assert.equal(m.report.triangles, answer.triangles)
  assert(Math.abs(m.report.volume_mm3 - answer.volume_mm3) < 1e-7)
  for (const type of ['stl', 'obj']) {
    const bytes = await readFile(join(tmp, name, 'part.' + type))
    assert(Buffer.from(core.build(recipe, type)).equals(bytes), name + ' ' + type + ' mismatch')
  }
  const binary = Buffer.from(core.build(recipe, 'glb'))
  assert.equal(binary.readUInt32LE(8), binary.length)
  const gltf = await new GLTFLoader().parseAsync(
    binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.length),
    '',
  )
  const restored = gltf.scene.children[0]
  assert.equal(restored.material.color.getHexString(), '297ba2')
  assert.deepEqual(Array.from(restored.geometry.index.array), m.faces.flat())
  const json = JSON.parse(binary.toString('utf8', 20, 20 + binary.readUInt32LE(12)))
  assert.equal(json.accessors[1].count, m.faces.length * 3)
  assert.equal(json.buffers[0].byteLength, m.points.length * 12 + m.faces.length * 12)
  const start = 28 + binary.readUInt32LE(12)
  for (let i = 0; i < m.points.length; i++) {
    const [x, y, z] = m.points[i]
    for (const [j, mm] of [x, z, -y].entries())
      assert.equal(binary.readFloatLE(start + i * 12 + 4 * j), Math.fround(mm / 1000))
  }
  const model = strFromU8(unzipSync(core.build(recipe, '3mf'))['3D/3dmodel.model'])
  assert.equal(model.match(/<triangle /g).length, m.faces.length)
  assert.equal(model.match(/<vertex /g).length, m.points.length)
  assert.ok(model.includes('unit="millimeter"'))
  assert.ok(model.includes('displaycolor="#297BA2FF"'))
  assert.throws(() => core.build(recipe, '3mf', 'red'))
  const png = Buffer.from(core.build(recipe, 'png'))
  assert.equal(png.readUInt32BE(16), 840)
  assert.throws(() => core.build({ features: [] }))
}
console.log('Both fixtures: native/WASM meshes, STL, OBJ, GLB topology/colour and 3MF units verified')
await rm(tmp, { recursive: true, force: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  for (const width of [1400, 390, 1024, 320]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 1024 ? 600 : 860 },
      hasTouch: width < 600,
      reducedMotion: 'reduce',
    })
    const button = (name) => p.getByRole('button', { name, exact: true })
    p.setDefaultTimeout(12000)
    p.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    p.on('console', (m) => {
      if (m.type() === 'error') {
        console.error(m.text())
        errors.push(m.text())
      }
    })
    await p.goto(server.resolvedUrls.local[0])
    await p.getByText('闭合实体').waitFor()
    await p.evaluate(() => document.fonts.ready)
    await p.waitForFunction(
      () =>
        document.querySelector('canvas').width > 300 &&
        document.querySelector('.labels text')?.textContent === '76',
    )
    const c = p.locator('canvas')
    const before = await c.screenshot()
    assert(before.length > 3500)
    if (process.env.CAPTURE && (width === 1400 || width === 390))
      await p.screenshot({ path: width === 1400 ? 'examples/workbench.png' : 'examples/small.png' })
    assert(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'page overflow ' + width,
    )
    await c.press('ArrowLeft')
    assert(!(await c.screenshot()).equals(before))
    await button('俯视').click()
    const [stl] = await Promise.all([p.waitForEvent('download'), button('导出').click()])
    const coarse = await readFile(await stl.path())
    assert(coarse.equals(await readFile('examples/hub.stl')))
    const length = p.getByLabel('长度', { exact: true })
    await length.fill('82')
    await length.press('Enter')
    await p.waitForFunction(() => document.querySelector('.labels text').textContent === '82')
    await button('撤销').click()
    assert.equal(await length.inputValue(), '76')
    await button('重做').click()
    assert.equal(await length.inputValue(), '82')
    await p.getByLabel('圆角', { exact: true }).fill('99')
    await p.getByLabel('圆角', { exact: true }).press('Enter')
    await p.getByRole('alert').waitFor()
    await button('JSON').click()
    await p.getByLabel('JSON 配方').fill('{"features":[]}')
    await button('应用配方').click()
    await p.getByRole('alert').waitFor()
    await button('参数').click()
    for (const name of ['开槽支架', '分度盘', '导轨底板']) {
      await p.getByLabel('零件示例').selectOption({ label: name })
      await p.getByRole('heading', { name }).waitFor()
      assert.equal(await p.getByRole('alert').count(), 0)
    }
    await p.getByLabel('零件示例').selectOption({ label: '轴承法兰' })
    if (width === 1400) {
      await button('黄铜').click()
      for (const type of ['glb', '3mf']) {
        await p.getByLabel('文件格式').selectOption(type)
        const [saved] = await Promise.all([p.waitForEvent('download'), button('导出').click()])
        assert(saved.suggestedFilename().endsWith('.' + type))
        const fixture = JSON.parse(await readFile('examples/hub.json', 'utf8'))
        assert((await readFile(await saved.path())).equals(Buffer.from(core.build(fixture, type, '#d18c27'))))
      }
    }
    await p.getByLabel('文件格式').selectOption('png')
    const [picture] = await Promise.all([p.waitForEvent('download'), button('导出').click()])
    assert((await readFile(await picture.path())).readUInt32BE(16) > 200)
    await p.close()
    console.log(width, 'camera, export, update, rollback, errors and presets OK')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
