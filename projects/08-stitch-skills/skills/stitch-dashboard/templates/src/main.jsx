import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query'
import {Activity, RefreshCw, ScanLine, Smartphone} from 'lucide-react'
import {gsap} from 'gsap'
import {useMotion,CountUp} from './motion'
import {DataTable} from '@/components/data-table'
import {Button} from '@/components/ui/button'
import {Dialog,DialogContent,DialogDescription,DialogTitle,DialogTrigger} from '@/components/ui/dialog'
import {createWeb} from './screens/components.mjs'
import screens from './screens/screens.mjs'
import {validate,chainRead} from './source.mjs'
import './theme.css'
import './brand.css'

const Preview=createWeb(React)
const title=screens[0].title||'数据总览'
document.title=title
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,staleTime:60000}}})

function ChainStatus() {
  const endpoint=import.meta.env.VITE_READ_RPC
  const address=import.meta.env.VITE_READ_ADDRESS
  const ledger=useQuery({queryKey:['public-ledger',address],queryFn:({signal})=>chainRead(endpoint,address,signal),
    enabled:Boolean(endpoint&&address)})
  if(!endpoint||!address)return null
  return <p className="text-sm py-3">{ledger.isPending?'正在读取公开节点…':ledger.isError?'无法读取节点。':
    '区块 '+ledger.data.block+' · 余额 '+ledger.data.wei+' wei'}</p>
}

function Breakdown({data,group,select,quiet}) {
  const track=useRef(null)
  const summary=new Map()
  for(const row of data.rows){
    const category=String(row[data.group])
    summary.set(category,(summary.get(category)||0)+row[data.measure])
  }
  const entries=[...summary].sort((a,b)=>b[1]-a[1])
  const total=entries.reduce((n,[,value])=>n+value,0)
  const label=data.fields.find(f=>f.key===data.measure).label
  useEffect(()=>{
    if(quiet)return
    const tween=gsap.fromTo(track.current,{clipPath:'inset(0 98% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:.65,ease:'expo.out'})
    return ()=>{tween.kill();track.current?.style.removeProperty('clip-path')}
  },[data,quiet])
  return <section className="summary" aria-label="按组统计">
    <div className="flex flex-wrap gap-2 items-baseline justify-between">
      <h2 className="text-xl font-semibold">{label}分布</h2>
      <div className="text-sm text-muted-foreground">合计 <b className="text-foreground"><CountUp to={total} quiet={quiet}/></b></div>
    </div>
    <div ref={track} className="flex gap-0.5 my-5 h-6 rounded-md overflow-hidden bg-muted" aria-hidden="true">
      {entries.map(([name,n],i)=><span key={name} className={'swatch tint'+i%5} style={{flex:n}}/>)}
    </div>
    <div className="flex flex-wrap gap-3 items-center">
      <Button variant={group===null?'default':'outline'} aria-pressed={group===null} onClick={()=>select(null)}>全部</Button>
      {entries.map(([name,n],i)=><Button key={name} variant="outline" aria-pressed={group===name}
        aria-label={'只看'+name} onClick={()=>select(group===name?null:name)}
        className={group===name?'bg-muted ring-2 ring-primary':''}>
        <span className={'h-2.5 w-2.5 rounded-full swatch tint'+i%5}/>{name}<b>{n.toLocaleString('zh-CN')}</b>
        <span className="text-muted-foreground">{total?(n/total*100).toFixed(1):0}%</span>
      </Button>)}
    </div>
  </section>
}

function Desk() {
  const quiet=useMotion()
  const [group,setGroup]=useState(null)
  const query=useQuery({queryKey:['records'],queryFn:async({signal})=>{
    const response=await fetch('./data.json',{signal,cache:'no-store'})
    if(!response.ok)throw Error('读取数据失败（HTTP '+response.status+'）')
    return validate(await response.json())
  }})
  const data=query.data
  const rows=data?.rows.filter(row=>group===null||String(row[data.group])===group)
  return <main className="app-shell">
    <header className="flex flex-wrap gap-y-4 gap-x-3 items-center justify-between pb-6 border-b border-border">
      <div><h1 className="font-bold text-3xl sm:text-4xl tracking-tight flex items-center gap-3"><Activity size={31} strokeWidth={2.6} className="text-primary"/>{title}</h1>
      {data?.source&&<p className="text-sm text-muted-foreground mt-2">{data.source}</p>}</div>
      <div className="flex items-center gap-2">
        <Dialog>
          <DialogTrigger asChild><Button variant="outline"><Smartphone size={17}/>查看设计</Button></DialogTrigger>
          <DialogContent>
            <DialogTitle className="font-bold pr-10">原始屏幕</DialogTitle>
            <DialogDescription className="mb-3 text-sm text-muted-foreground">查看导入页面的组件预览</DialogDescription>
            <div inert={true}><Preview/></div>
          </DialogContent>
        </Dialog>
        <Button onClick={()=>{setGroup(null);query.refetch()}} disabled={query.isFetching}><RefreshCw size={16}/>更新数据</Button>
      </div>
    </header>
    <ChainStatus/>
    {query.isPending&&<p role="status" className="py-12">正在读取数据…</p>}
    {query.isError&&<p role="alert" className="py-6">{query.error.message}。{data?'保留上次内容。':''}检查数据文件后点更新数据。</p>}
    {data&&data.rows.length===0&&<p role="status" className="py-12">还没有记录。添加数据后再刷新。</p>}
    {data?.rows.length>0&&<>
      <Breakdown data={data} group={group} select={setGroup} quiet={quiet}/>
      <DataTable key={group??'all'} fields={data.fields} rows={rows} title={data.table}/>
    </>}
    <footer className="mt-10 pt-4 border-t border-border flex items-center gap-2 text-sm text-muted-foreground">
      <ScanLine size={16}/> 来源　{data?.source||'本机数据文件'}
    </footer>
  </main>
}

createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><Desk/></QueryClientProvider>)
