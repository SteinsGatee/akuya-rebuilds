// Server-only provider. Never import secrets or provider URLs into the shipped game.
import { limits, modes, remix, themes, validate } from './design.js'

export function combine(spec, patches) {
  const changes = Object.create(null)
  for (const patch of patches) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch))
      throw new Error('每份改动必须为 JSON 对象')
    for (const [key, value] of Object.entries(patch)) {
      if (Object.hasOwn(changes, key) && changes[key] !== value)
        throw new Error('多份方案在 ' + key + ' 上有冲突')
      changes[key] = value
    }
  }
  return remix(validate(spec), changes)
}

export async function generate(spec, instruction) {
  const model = process.env.ARCADE_MODEL
  if (!model) throw new Error('请设置 ARCADE_MODEL 后启动服务。')
  if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 2000)
    throw new Error('请用 1–2000 字描述要做的游戏。')
  const url = process.env.ARCADE_URL || 'http://127.0.0.1:11434/v1/chat/completions'
  const headers = { 'Content-Type': 'application/json' }
  if (process.env.ARCADE_TOKEN) headers.Authorization = 'Bearer ' + process.env.ARCADE_TOKEN
  const prompt = [
    '你是小游戏策划师。把需求翻译成作品 JSON 改动。仅输出对象，只含需要改动的字段。不能包含代码或 Markdown。',
    'title 为不超过 14 字的原创标题。mode 和 theme 为下面的英文编号。',
    '可用玩法 ' + JSON.stringify(modes),
    '可用色调 ' + JSON.stringify(Object.fromEntries(Object.entries(themes).map(([k, v]) => [k, v.name]))),
    '数值字段均为整数，范围 ' + JSON.stringify(limits),
    'speed 是百分比。garden、maze、pairs 和 pipes 只能调整时限、种子、标题和色调，使用固定目标。',
    '更换 mode 会重置该玩法的默认参数。搭配合理时限。',
  ].join('\n')
  const res = await fetch(url, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(90000),
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: prompt },
        { role: 'user', content: JSON.stringify({ current: validate(spec), instruction }) },
      ],
    }),
  })
  if (!res.ok) throw new Error('模型请求失败，HTTP ' + res.status)
  const payload = await res.json()
  const patch = JSON.parse(payload.choices[0].message.content)
  return remix(spec, patch)
}
