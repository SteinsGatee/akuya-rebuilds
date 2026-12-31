import React,{useRef,useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {gsap} from 'gsap'
import {CountUp,useMotion} from './motion'
import {createWeb} from './screens/components.mjs'
import pages from './routes.json'
import repairs from './repairs.json'
import './site.css'
const Screen=createWeb(React)

function current(){
  const index=pages.findIndex(page=>page.id===location.hash.slice(1))
  return index<0?0:index
}
function App(){
  const [page,setPage]=useState(current)
  const [message,show]=useState('')
  const stage=useRef(null)
  const quiet=useMotion()
  const item=pages[page]
  const fixes=repairs[item.id]||{}
  useEffect(()=>{
    function navigate(){setPage(current()); show('');window.scrollTo(0,0)}
    addEventListener('hashchange',navigate)
    return ()=>removeEventListener('hashchange',navigate)
  },[])
  useEffect(()=>{
    document.title=item.title
    stage.current.focus({preventScroll:true})
    if(quiet)return
    const tween=gsap.fromTo(stage.current,{opacity:.75,y:6},{opacity:1,y:0,duration:.26,ease:'expo.out'})
    return ()=>tween.kill()
  },[item,quiet])
  const move=target=>{location.hash=pages[target].id}
  return <div className="site">
    <nav aria-label="页面">
      <span className="position"><CountUp to={page+1} quiet={quiet}/> / {pages.length}</span>
      {pages.map((section,i)=><a key={section.id} href={'#'+section.id} aria-current={page===i?'page':undefined}>{section.title}</a>)}
    </nav>
    <div ref={stage} tabIndex={-1} data-page={item.id} className={fixes.fit?'fit':''}>
      {fixes.heading&&<h1>{item.title}</h1>}
      <Screen key={page} page={page} onAction={(_,id)=>{
        const target=item.routes[id]
        if(target==null)show('这是本地界面预览，未连接业务服务。')
        else move(target)
      }}/>
      {fixes.links&&item.missing.map(x=><button className="continuation" key={x.label} onClick={()=>move(x.target)}>{x.label}</button>)}
      <p role="status" aria-live="polite">{message}</p>
    </div>
  </div>
}
createRoot(document.getElementById('root')).render(<App/>)
