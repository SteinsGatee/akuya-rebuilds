import { zipSync, strToU8 } from 'fflate'
import { validate, modes } from './design.js'
import { playable } from './portable.js'

export function inspectBuild(spec, html) {
  validate(spec)
  const bytes = strToU8(html).length
  const remote = html.match(/<(?:script|img|iframe|link)\b[^>]*\b(?:src|href)=["']https?:[^>]+>/gi) || []
  const flags = []
  if (remote.length) flags.push('存在远程资源')
  if (!html.includes('id="play"') || !html.includes('id="pause"')) flags.push('缺少开始或暂停操作')
  if (spec.cta && bytes > 5 * 1024 * 1024) flags.push('体验广告超过本工作台的 5 MiB 预算')
  return {
    bytes,
    standalone: !remote.length,
    flags,
    mode: spec.mode,
    orientation: spec.orientation || 'portrait',
    includesCTA: Boolean(spec.cta),
  }
}

export function packageProject(spec, engine, assets = {}) {
  const html = playable(spec, engine)
  const checks = inspectBuild(spec, html)
  if (checks.flags.length) throw new Error(checks.flags.join('，'))
  const json = (value) => strToU8(JSON.stringify(value, null, 2) + '\n')
  const source = modes[spec.mode]
  const files = {
    'index.html': strToU8(html),
    'game.json': json(spec),
    'release.json': json({ title: spec.title, instructions: source.hint, controls: source.keys, ...checks }),
    'embed.html': strToU8(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{border:0;display:block;width:100%;height:100svh}</style><iframe title="本地试玩" src="index.html"></iframe>',
    ),
    'README.txt': strToU8(
      '双击 index.html 试玩。将 game.json 导入小游坊可继续改编。\n' + source.hint + '\n' + source.keys + '\n',
    ),
  }
  for (const key of ['cover.png', 'trailer.mp4', 'qa.json']) if (assets[key]) files[key] = assets[key]
  return zipSync(files, { level: 6 })
}
