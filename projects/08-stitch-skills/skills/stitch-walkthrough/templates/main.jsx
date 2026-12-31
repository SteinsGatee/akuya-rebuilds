import React,{useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Player} from '@remotion/player'
import {Film,duration,fps,framesPerShot} from './Film'
import scenes from './scenes.json'

function Viewer() {
  const ref=useRef(null)
  const [current,set]=useState(0)
  const fixed=new URLSearchParams(location.search).has('export')
  function seek(frame){
    set(frame);ref.current.seekTo(frame)
  }
  return <main style={{font:'16px system-ui',color:'#183952',textAlign:'center'}}>
    {!fixed&&<h1 style={{fontSize:22}}>屏幕导览</h1>}
    <div id="canvas" style={{width:fixed?390:'min(95vw,325px)',margin:'auto'}}>
      <Player ref={ref} component={Film} durationInFrames={duration} compositionWidth={780} compositionHeight={1688}
        fps={fps} controls={!fixed} style={{width:'100%'}}/>
    </div>
    {fixed?<input type="number" min={0} max={duration-1} aria-label="指定导出帧" value={current} onChange={e=>seek(Number(e.target.value))}/>:
      <nav style={{padding:12}}>{scenes.map((scene,i)=><button key={i} onClick={()=>seek(i*framesPerShot+8)}
        style={{margin:5,padding:'12px 16px',cursor:'pointer',background:'#143f68',color:'#fff',border:0,borderRadius:8}}>
        {i+1}. {scene.title}
      </button>)}</nav>}
  </main>
}
createRoot(document.getElementById('root')).render(<Viewer/>)
