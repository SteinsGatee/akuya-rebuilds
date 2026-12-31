import {readFile,writeFile,appendFile,cp,copyFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {kit} from '../../stitch-shadcn/scripts/kit.mjs'
import {build} from '../../stitch-components/scripts/build.mjs'
import {validate} from '../templates/src/source.mjs'

export async function dashboard(html,records,out,tokens) {
  const data=validate(JSON.parse(await readFile(records,'utf8')))
  const text=await readFile(html,'utf8')
  const vars=tokens?JSON.parse(await readFile(tokens,'utf8')).variables:{}
  const color=value=>typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value.trim())?value.trim():null
  const accent=color(vars['--primary'])||color(vars['--route'])||color(text.match(/--(?:route|primary)\s*:\s*(#[a-f0-9]{6})/i)?.[1])
  await kit(out,['gsap','lenis','@tanstack/react-query'])
  await cp(fileURLToPath(new URL('../templates',import.meta.url)),out,{recursive:true})
  const screens=await build([html],join(out,'src/screens'))
  await copyFile(records,join(out,'public/data.json'))
  if(accent) {
    const values=accent.slice(1).match(/../g).map(s=>parseInt(s,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
    const lum=values.reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0)
    await appendFile(join(out,'src/brand.css'),'\n:root{--primary:'+accent+';--primary-foreground:'+(lum>.179?'#000':'#fff')+'}\n')
  }
  const note='# '+screens[0].title+'\n\n运行 npm install 和 npm run dev。生产构建使用 npm run build。\n\n'+
    'public/data.json 提供 '+data.rows.length+' 行样本，按 '+data.group+' 分组，汇总 '+data.measure+'。编辑后点击更新数据。\n'
  await writeFile(join(out,'README.md'),note)
  return {accent,title:screens[0].title,rows:data.rows.length}
}
if(import.meta.main){
  const [html,records,output,tokens]=process.argv.slice(2)
  if(!output)throw Error('用法  node dashboard.mjs <HTML> <记录 JSON> <新目录> [tokens.json]')
  console.log(await dashboard(html,records,output,tokens))
}
