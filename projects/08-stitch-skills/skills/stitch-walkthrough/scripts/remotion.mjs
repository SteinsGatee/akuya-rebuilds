import {chromium} from 'playwright-core'
import {copyFile,realpath,mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {build,preview} from 'vite'
import {scaffold,writeJSON} from '../../stitch-shadcn/scripts/kit.mjs'

export async function player(sources,out) {
  const browser=await chromium.launch({channel:'chrome'})
  const scenes=[]
  try{
    for(const source of sources) {
      const url=pathToFileURL(await realpath(source)).href
      const page=await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844},deviceScaleFactor:2})
      await page.route('**/*',route=>route.request().url()===url?route.continue():route.abort())
      await page.goto(url)
      const src='data:image/png;base64,'+(await page.screenshot()).toString('base64')
      scenes.push({title:await page.title()||'预览',src})
      await page.close()
    }
  }finally{await browser.close()}
  await scaffold(out,['remotion','@remotion/player'])
  for(const name of ['Film.jsx','main.jsx'])await copyFile(new URL('../templates/'+name,import.meta.url),join(out,'src',name))
  await writeJSON(join(out,'src/scenes.json'),scenes)
  return scenes.length
}

export async function render(out,mp4,count) {
  const root=resolve(out)
  await build({root,base:'./',logLevel:'error'})
  const server=await preview({root,logLevel:'error',preview:{host:'127.0.0.1',port:0,open:false}})
  const browser=await chromium.launch({channel:'chrome'})
  const temp=await mkdtemp(join(tmpdir(),'stitch-motion-'))
  try {
    const page=await browser.newPage({viewport:{width:390,height:900},deviceScaleFactor:2})
    await page.goto(server.resolvedUrls.local[0]+'?export')
    const field=page.getByLabel('指定导出帧')
    for(let i=0;i<count*48;i++) {
      await field.fill(String(i))
      const still=page.locator('[data-film-frame="'+i+'"] img')
      await still.waitFor({timeout:5000})
      await still.evaluate(img=>img.decode())
      await page.screenshot({path:join(temp,'f'+i+'.png'),clip:{x:0,y:0,width:390,height:844}})
    }
    await promisify(execFile)('ffmpeg',['-nostdin','-loglevel','error','-n','-framerate','24','-i',join(temp,'f%d.png'),
      '-an','-pix_fmt','yuv420p','-c:v','libx264','-crf','17','-preset','veryfast','-movflags','+faststart',mp4])
  } finally {await browser.close();await server.close();await rm(temp,{recursive:true,force:true})}
}

if(import.meta.main) {
  const [out,...args]=process.argv.slice(2)
  const mp4=args[0]==='--mp4'?args.splice(0,2)[1]:null
  if(!out||!args.length)throw Error('用法  node remotion.mjs <新工程> [--mp4 成片] <HTML...>')
  const count=await player(args,out)
  if(mp4)await render(out,mp4,count)
  console.log(count,'个镜头',mp4||'已生成编辑工程')
}
