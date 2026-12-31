import { readFeed, endpoint } from './src/feed.mjs'
import { readFile, writeFile } from 'node:fs/promises'

const file = process.argv[2]
async function fresh() {
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error('Source returned HTTP ' + response.status)
  return response.json()
}
const feed = readFeed(file ? JSON.parse(await readFile(file, 'utf8')) : await fresh())
await writeFile(new URL('./src/snapshot.json', import.meta.url), JSON.stringify(feed, null, 2) + '\n')
console.log(feed.updated, feed.rows.length, 'records')
