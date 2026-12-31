export const endpoint = 'https://raw.githubusercontent.com/4lwayz/portwatch-vi/main/data/tracker.json'
export const source = 'https://github.com/4lwayz/portwatch-vi/blob/main/data/tracker.json'
export const stages = [
  ['loads', '加载'],
  ['boots', '启动'],
  ['menu', '菜单'],
  ['world', '场景'],
  ['playable', '操作'],
  ['story', '剧情'],
]

export function readFeed(data) {
  if (!Number.isFinite(Date.parse(data?.updated)) || !Array.isArray(data?.efforts)) {
    throw new Error('数据日期或项目清单有误')
  }
  const ids = new Set()
  const rows = data.efforts
    .filter((e) => ['tracked', 'watchlist'].includes(e.tier))
    .map((e) => {
      if (!e.id || ids.has(e.id) || !e.name || !e.gta) throw new Error('有重复或缺失的项目记录')
      ids.add(e.id)
      const marks = stages.map(([key]) => {
        const n = e.gta[key]
        return Number.isFinite(n) ? Math.max(0, Math.min(n, 1)) : null
      })
      const fps = e.gta.fps
      return {
        id: e.id,
        tier: e.tier,
        name: e.name,
        marks,
        fps: Number.isFinite(fps) && fps > 0 ? fps : null,
        gpu: (e.gpu ?? []).filter((x) => ['AMD', 'NVIDIA', 'Intel'].includes(x)),
        date: e.assessedAt?.slice(0, 10) ?? null,
        status: e.stats?.missing ? '仓库不可用' : e.stats?.archived ? '已归档' : null,
      }
    })
  if (!rows.length) throw new Error('没有可显示的记录')
  return { updated: new Date(data.updated).toISOString(), rows }
}

export const progress = (row) => row.marks.reduce((sum, mark) => sum + (mark ?? 0), 0)
export const stage = (row) => stages[row.marks.lastIndexOf(1)]?.[1] ?? '准备中'

export function ranking(rows, { query, gpu, sort }) {
  const term = query.trim().toLowerCase()
  return rows
    .filter((row) => row.name.toLowerCase().includes(term) && (gpu === 'all' || row.gpu.includes(gpu)))
    .sort((a, b) => {
      const score = progress(b) - progress(a)
      const frames = (b.fps ?? 0) - (a.fps ?? 0)
      const date = (b.date ?? '').localeCompare(a.date ?? '')
      const tie = a.name.localeCompare(b.name)
      if (sort === 'frames') return frames || score || tie
      if (sort === 'date') return date || score || tie
      return score || frames || tie
    })
}
