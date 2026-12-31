// React Bits CountUp interaction adapted by Akuya for this page. See REACT-BITS-LICENSE.txt.
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {gsap} from 'gsap'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'

const media=matchMedia('(prefers-reduced-motion: reduce)')
export function useMotion() {
  const [quiet,set]=useState(media.matches)
  useEffect(()=>{
    const change=()=>set(media.matches)
    media.addEventListener('change',change)
    return ()=>media.removeEventListener('change',change)
  },[])
  useEffect(()=>{
    if(quiet)return
    const scroll=new Lenis({autoRaf:true,anchors:true,lerp:.15})
    return ()=>scroll.destroy()
  },[quiet])
  return quiet
}

export function CountUp({to,quiet}) {
  const span=useRef(null),previous=useRef(0)
  const show=value=>value.toLocaleString('zh-CN',{maximumFractionDigits:2})
  useLayoutEffect(()=>{
    const el=span.current,number={value:previous.current}
    previous.current=to
    if(quiet){el.textContent=show(to);return}
    const tween=gsap.to(number,{value:to,duration:.65,ease:'expo.out',
      onUpdate(){el.textContent=show(Number.isInteger(to)?Math.round(number.value):number.value)}})
    return ()=>tween.kill()
  },[to,quiet])
  return <><span className="sr-only">{show(to)}</span><span ref={span} aria-hidden="true">{show(to)}</span></>
}
