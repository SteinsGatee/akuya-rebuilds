import React from 'react'
import {AbsoluteFill,Img,Sequence,interpolate,spring,useCurrentFrame,useVideoConfig} from 'remotion'
import scenes from './scenes.json'

export const framesPerShot=48
export const duration=framesPerShot*scenes.length
export const fps=24

function Shot({scene,index}){
  const frame=useCurrentFrame()
  const {fps}=useVideoConfig()
  const entry=spring({frame,fps,config:{mass:0.8,damping:20,stiffness:160}})
  const zoom=interpolate(frame,[0,framesPerShot-1],[1,1.036],{extrapolateRight:'clamp'})
  const offset=index?18*(1-entry):0
  return <AbsoluteFill style={{background:'#e6ebef',overflow:'hidden'}}>
    <Img src={scene.src} alt={scene.title} style={{width:'100%',height:'100%',objectFit:'cover',
      transform:'translateY('+offset+'px) scale('+zoom+')',transformOrigin:'50% 5%'}}/>
  </AbsoluteFill>
}

export function Film(){
  const frame=useCurrentFrame()
  return <AbsoluteFill data-film-frame={frame}>
    {scenes.map((scene,i)=><Sequence key={i} from={i*framesPerShot} durationInFrames={framesPerShot}>
      <Shot scene={scene} index={i}/>
    </Sequence>)}
  </AbsoluteFill>
}
