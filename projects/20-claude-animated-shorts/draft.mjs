import { readFile, writeFile } from 'node:fs/promises'
import { storyboard } from './script.js'
import { checkStory } from './timeline.js'

const [file, destination] = process.argv.slice(2)
try {
  if (!file || !destination) throw new Error('用法  node draft.mjs 剧本.txt 分镜.json')
  const story = checkStory(storyboard(await readFile(file, 'utf8')))
  await writeFile(destination, JSON.stringify(story, null, 2) + '\n', { flag: 'wx' })
  console.log(story.title, story.shots.length + ' 个镜头，' + story.cast.length + ' 个角色')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
