import {readFile,mkdir,writeFile,copyFile} from 'node:fs/promises'
import {join} from 'node:path'
import {build} from '../../stitch-components/scripts/build.mjs'
import {planFor} from '../../stitch-loop/templates/routes.mjs'
import {webProject} from '../../stitch-loop/scripts/loop.mjs'

export async function native(manifest,folder,out) {
  const site=JSON.parse(await readFile(manifest,'utf8'))
  await mkdir(out)
  webProject(manifest,join(out,'plan'))
  const screens=await build(site.pages.map(page=>join(folder,page.id+'.html')),join(out,'screens'))
  const routes=planFor(screens,site)
  await writeFile(join(out,'routes.json'),JSON.stringify(routes,null,2)+'\n')
  for(const name of ['navigation.mjs','App.jsx'])await copyFile(new URL('../templates/'+name,import.meta.url),join(out,name))
  await writeFile(join(out,'README.md'),'# '+site.title+'\n\n把当前目录放到宿主 React Native 项目中，从 App.jsx 引入默认导出。通过 onAction(index,id,value) 接收未绑定的业务事件。\n')
  return routes
}
if(import.meta.main) {
  const [manifest,folder,out]=process.argv.slice(2)
  if(!out)throw Error('用法  node native.mjs <站点 JSON> <屏幕目录> <新目录>')
  console.log((await native(manifest,folder,out)).length,'个原生屏幕')
}
