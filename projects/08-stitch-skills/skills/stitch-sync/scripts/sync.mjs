import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {capture} from '../../stitch-capture/scripts/capture.mjs'

const json=async path=>JSON.parse(await readFile(path,'utf8'))
const script=name=>fileURLToPath(new URL('../../stitch-'+name,import.meta.url))
function python(scriptName,...args){return execFileSync('python3',[script(scriptName),...args],{encoding:'utf8'})}

export async function prepare(manifest,source,destination) {
  const site=await json(manifest)
  await mkdir(destination)
  python('site/scripts/site.py',manifest,join(destination,'contract'))
  const folder=join(destination,'screens')
  await mkdir(folder)
  const live=/^https?:\/\//.test(source)
  const captures=[]
  for (const page of site.pages) {
    const url=live?new URL(page.path||'/'+page.id,source):null
    if(url&&url.origin!==new URL(source).origin)throw Error('页面不得离开本机预览来源')
    const input=live?url.href:join(source,page.id+'.html')
    const shot=await capture(input,join(folder,page.id+'.html'))
    captures.push({id:page.id,warnings:shot.warnings})
  }
  const scan=join(destination,'styles')
  python('system/scripts/system.py',live?folder:source,scan)
  const theme=join(destination,'theme')
  python('design/scripts/design.py',join(scan,'tokens.json'),manifest,theme)
  python('site/scripts/site.py',manifest,join(destination,'plan'),'--screens',folder,'--design',join(theme,'DESIGN.md'))
  await writeFile(join(destination,'captures.json'),JSON.stringify(captures,null,2)+'\n')
  return captures
}

function files(item) {
  if(Array.isArray(item))return item.flatMap(files)
  if(!item||typeof item!=='object')return []
  if(typeof item.path==='string'&&typeof item.content==='string')return [item]
  if(item.type==='text'&&typeof item.text==='string') {
    try{return files(JSON.parse(item.text))}catch{return []}
  }
  return ['structuredContent','content','files','result'].flatMap(key=>files(item[key]))
}

export async function verify(planFile,response) {
  const plan=await json(planFile)
  const intended=plan.filter(op=>op.name==='file_save').flatMap(op=>op.arguments.files)
  const actual=new Map(files(await json(response)).map(file=>[file.path,file.content]))
  const checked=intended.filter(file=>file.mimeType==='text/html').map(file=>({
    path:file.path,state:!actual.has(file.path)?'missing':file.content===actual.get(file.path)?'matched':'changed'
  }))
  return {passed:checked.length>0&&checked.every(row=>row.state==='matched'),screens:checked}
}

if(import.meta.main) {
  const [action,...args]=process.argv.slice(2)
  if(action==='prepare'&&args.length===3)console.log(await prepare(...args))
  else if(action==='verify'&&args.length===2) {
    const result=await verify(...args)
    console.log(JSON.stringify(result,null,2))
    if(!result.passed)process.exitCode=1
  } else throw Error('用法  node sync.mjs prepare <站点 JSON> <本机来源> <新目录> | verify <上传计划> <回读结果>')
}
