import { writeFile } from 'node:fs/promises'
import { catalog, spriteSheet } from './index.js'
import { png } from './png.js'
const [id, base, palette] = process.argv.slice(2)
if (!id || id === '--list') {
  for (const { id, category, name } of catalog()) console.log([category, id, name].join('\t'))
} else {
  const sheet = spriteSheet(id, { palette })
  await writeFile((base || id) + '.png', png(sheet))
  await writeFile((base || id) + '.json', JSON.stringify(sheet.meta, null, 2) + '\n')
}
