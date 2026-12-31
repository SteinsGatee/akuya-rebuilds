import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {build as bundle,preview} from 'vite'
import {chromium} from 'playwright-core'
import {scaffold,writeJSON} from '../../stitch-shadcn/scripts/kit.mjs'
import {build} from '../../stitch-components/scripts/build.mjs'
import {planFor} from '../templates/routes.mjs'

const readJSON=async path=>JSON.parse(await readFile(path,'utf8'))
const local=ref=>fileURLToPath(new URL(ref,import.meta.url))
export function webProject(manifest,out) {
  execFileSync('python3',[local('../../stitch-site/scripts/site.py'),manifest,out],{stdio:'pipe'})
}

async function check(out,site,iteration) {
  const root=resolve(out)
  await bundle({root,base:'./',logLevel:'error'})
  const service=await preview({root,logLevel:'error',preview:{host:'127.0.0.1',port:0,open:false}})
  const origin=service.resolvedUrls.local[0]
  const browser=await chromium.launch({channel:'chrome'})
  const problems=[],checks=[]
  try {
    for(const width of [390,1280]) {
      const page=await browser.newPage({viewport:{width,height:830},hasTouch:width===390,reducedMotion:'reduce'})
      page.on('pageerror',error=>problems.push({kind:'exception',error:error.message,width}))
      for(const screen of site.pages) {
        const go=async()=>{
          await page.goto(origin+'#'+screen.id)
          await page.locator('[data-page="'+screen.id+'"]').waitFor({timeout:5000})
        }
        await go()
        const panel=page.locator('[data-page]')
        const result=await panel.evaluate(el=>({
          fit:document.documentElement.scrollWidth<=innerWidth+1 &&
            [...el.querySelectorAll('button')].every(b=>b.getBoundingClientRect().height>=40),
          heading:!!el.querySelector('h1')?.textContent?.trim()
        }))
        for(const kind in result) if(!result[kind])problems.push({kind,width,id:screen.id})
        await page.screenshot({path:join(out,'checks',iteration+'-'+screen.id+'-'+width+'.png'),fullPage:true})
        for(const [label,target] of Object.entries(screen.links)) {
          await go()
          const control=panel.getByRole('button',{name:label,exact:true}).or(panel.getByRole('link',{name:label,exact:true}))
          if(await control.count()!==1){problems.push({kind:'links',width,id:screen.id,label});continue}
          if(width===390)await control.tap({timeout:4000})
          else await control.press('Enter',{timeout:4000})
          await page.locator('[data-page="'+target+'"]').waitFor({timeout:4000})
          checks.push({from:screen.id,label,to:target,width})
        }
      }
      await page.close()
    }
  } finally {await browser.close();await service.close()}
  return {iteration,problems,checks}
}

function draft(page,direction) {
  const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+
    escape(page.title)+'</title><style>body{margin:0;background:#e6ebef;color:#143f68;font:16px/1.55 system-ui}main{padding:24px}button{padding:15px 18px;border:0;background:#143f68;color:white;font:600 16px system-ui;border-radius:10px;margin:10px 12px 0 0}h2{font-size:18px}</style>'+
    '<main><h1>'+escape(page.title)+'</h1><p>'+escape(page.goal)+'</p>'+
    page.sections.map(s=>'<h2>'+escape(s)+'</h2>').join('')+
    Object.keys(page.links).map(label=>'<button>'+escape(label)+'</button>').join('')+
    '</main></html>'
}

export async function loop(manifest,folder,out) {
  const site=await readJSON(manifest)
  await scaffold(out,['gsap','lenis'])
  webProject(manifest,join(out,'plan'))
  await mkdir(join(out,'checks'))
  let source=folder
  if(folder==='--draft'){
    source=join(out,'drafts')
    await mkdir(source)
    for(const page of site.pages)await writeFile(join(source,page.id+'.html'),draft(page,site.direction))
  }
  const screens=await build(site.pages.map(page=>join(source,page.id+'.html')),join(out,'src/screens'))
  const routes=planFor(screens,site)
  await writeJSON(join(out,'src/routes.json'),routes)
  for(const name of ['main.jsx','site.css'])await copyFile(local('../templates/'+name),join(out,'src',name))
  await copyFile(local('../../stitch-dashboard/templates/src/motion.jsx'),join(out,'src/motion.jsx'))
  await copyFile(local('../../stitch-dashboard/templates/REACT-BITS-LICENSE.txt'),join(out,'REACT-BITS-LICENSE.txt'))
  const repair={},log=[]
  for(let iteration=1;iteration<=2;iteration++){
    await writeJSON(join(out,'src/repairs.json'),repair)
    const report=await check(out,site,iteration)
    log.push(report)
    await writeJSON(join(out,'checks/validation.json'),log)
    if(!report.problems.length)return log
    for(const problem of report.problems) {
      if(!['fit','links','heading'].includes(problem.kind))throw Error('页面执行失败，请检查验证记录')
      repair[problem.id]??={}
      repair[problem.id][problem.kind]=true
    }
  }
  throw Error('页面仍有问题，请检查 checks/validation.json')
}

if(import.meta.main){
  const [manifest,source,out]=process.argv.slice(2)
  if(!out)throw Error('用法  node loop.mjs <站点简报> <页面目录或 --draft> <新目录>')
  const log=await loop(manifest,source,out)
  console.log(log.length,'轮检查，',log.at(-1).checks.length,'次真实跳转')
}
