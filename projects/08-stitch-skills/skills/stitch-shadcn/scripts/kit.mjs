import {cp,mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const files=['src/lib/utils.js','src/components/ui/button.jsx','src/components/ui/input.jsx',
  'src/components/ui/dialog.jsx','src/components/ui/table.jsx','src/components/data-table.jsx']
const modules=['@tanstack/react-table','@radix-ui/react-dialog','@radix-ui/react-slot',
  'class-variance-authority','clsx','tailwind-merge','lucide-react']
const root=new URL('../../../',import.meta.url)
export const writeJSON=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n')
export async function scaffold(folder,extras=[]) {
  const version=JSON.parse(await readFile(new URL('package.json',root),'utf8')).dependencies
  const deps=[...new Set(['react','react-dom','vite',...extras])]
  const dependencies=Object.fromEntries(deps.map(id=>{
    if(!version[id]) throw Error('缺少依赖 '+id)
    return [id,version[id]]
  }))
  await mkdir(folder)
  await mkdir(join(folder,'src'))
  await writeJSON(join(folder,'package.json'),{name:'stitch-workspace',private:true,type:'module',
    scripts:{dev:'vite --host 127.0.0.1',build:'vite build --base=./',preview:'vite preview --host 127.0.0.1'},dependencies})
  await writeFile(join(folder,'index.html'),'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Stitch 工作区</title></head>'+
    '<body style="margin:0"><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>')
}

export async function kit(folder, extras=[]) {
  await scaffold(folder,[...modules,'tailwindcss','@tailwindcss/vite',...extras])
  await cp(fileURLToPath(new URL('../templates',import.meta.url)),folder,{recursive:true})
  const config={$schema:'https://ui.shadcn.com/schema.json',style:'new-york',rsc:false,tsx:false,
    tailwind:{config:'',css:'src/theme.css',baseColor:'slate',cssVariables:true,prefix:''},
    aliases:{components:'@/components',ui:'@/components/ui',utils:'@/lib/utils',lib:'@/lib',hooks:'@/hooks'},iconLibrary:'lucide'}
  await writeJSON(join(folder,'components.json'),config)
  await writeJSON(join(folder,'jsconfig.json'),{compilerOptions:{baseUrl:'.',paths:{'@/*':['./src/*']}}})
  const sources=await Promise.all(files.map(async path=>({
    path,type:path.includes('/ui/')?'registry:ui':path.includes('/lib/')?'registry:lib':'registry:component',
    content:await readFile(join(folder,path),'utf8')
  })))
  const item={name:'records-table',type:'registry:block',title:'可筛选的明细表',
    description:'本地排序、分页、导出和键盘可操作的详情弹窗。',dependencies:modules,files:sources}
  await mkdir(join(folder,'public/r'),{recursive:true})
  await writeJSON(join(folder,'public/r/records-table.json'),{$schema:'https://ui.shadcn.com/schema/registry-item.json',...item})
  await writeJSON(join(folder,'registry.json'),{$schema:'https://ui.shadcn.com/schema/registry.json',
    name:'screen-workshop',homepage:'http://127.0.0.1:5173/',items:[{...item,files:sources.map(({path,type})=>({path,type}))}]})
  return item
}

if(import.meta.main) {
  const [out]=process.argv.slice(2)
  if(!out)throw Error('用法  node kit.mjs <新目录>')
  const result=await kit(out)
  await writeFile(join(out,'src/main.jsx'),`import React from 'react'
import {createRoot} from 'react-dom/client'
import {DataTable} from '@/components/data-table'
import './theme.css'
const fields=[{key:'station',label:'站点'},{key:'notices',label:'提醒数'}]
const rows=[{station:'东门站',notices:32},{station:'南市',notices:11}]
createRoot(document.getElementById('root')).render(<main className="mx-auto my-12 max-w-3xl px-5"><h1 className="text-3xl font-bold mb-8">到站提醒</h1><DataTable title="试用数据" fields={fields} rows={rows}/></main>)`)
  console.log(result.files.length,'个组件源文件和本地注册表已生成')
}
