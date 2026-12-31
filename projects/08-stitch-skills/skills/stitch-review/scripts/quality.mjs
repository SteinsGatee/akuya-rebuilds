import {chromium} from 'playwright-core'
import {realpath} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'

export async function quality(file){
  const url=pathToFileURL(await realpath(file)).href
  const browser=await chromium.launch({channel:'chrome'})
  const results=[]
  try {
    for(const width of [390,1280]) {
      const page=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce',javaScriptEnabled:false})
      await page.route('**/*',route=>route.request().url()===url?route.continue():route.abort())
      await page.goto(url)
      const data=await page.evaluate(()=>{
        const issues=[],sizes=new Set(),radii=new Set(),colors=new Set()
        const record=(type,element,explanation)=>issues.push({type,tag:element.tagName.toLowerCase(),
          label:(element.getAttribute('aria-label')||element.textContent||'').trim().slice(0,45),explanation})
        function rgb(value){
          if(!/^rgba?\(/.test(value))return null
          const values=value.match(/[\d.]+/g).map(Number)
          if(values.length===4&&values[3]!==1)return null
          return values.slice(0,3)
        }
        function brightness(values) {
          return values.map(v=>v/255).reduce((sum,c,i)=>sum+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4),0)
        }
        if(document.documentElement.scrollWidth>innerWidth+1)record('overflow',document.body,'正文超出当前视口')
        if(!document.querySelector('h1'))record('heading',document.body,'需要一级标题')
        if(!document.querySelector('meta[name=viewport]'))record('viewport',document.body,'缺少移动视口声明')
        for(const el of document.body.querySelectorAll('*')) {
          const rect=el.getBoundingClientRect(),style=getComputedStyle(el)
          if(!rect.width||!rect.height||!el.checkVisibility())continue
          if(style.borderRadius!=='0px')radii.add(style.borderRadius)
          if(el.matches('button,[role=button],input,select')&&Math.min(rect.width,rect.height)<40)record('target',el,'触控区域偏小')
          if(style.animationName!=='none'&&style.animationIterationCount==='infinite')record('motion',el,'减少动态效果时仍在循环')
          if(![...el.childNodes].some(n=>n.nodeType===3&&n.data.trim()))continue
          sizes.add(style.fontSize)
          colors.add(style.color)
          const foreground=rgb(style.color)
          let background=null,opaque=true
          for(let p=el;p;p=p.parentElement) {
            const css=getComputedStyle(p)
            if(css.opacity!=='1'||css.backgroundImage!=='none'){opaque=false;break}
            if(css.backgroundColor==='rgba(0, 0, 0, 0)')continue
            background=rgb(css.backgroundColor)
            if(!background)opaque=false
            break
          }
          if(!foreground||!opaque)continue
          const a=brightness(foreground),b=brightness(background||[255,255,255])
          const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
          const size=parseFloat(style.fontSize)
          if(ratio<(size>=24||size>=18.667&&+style.fontWeight>=700?3:4.5))record('contrast',el,'对比度 '+ratio.toFixed(2)+'，请核对颜色')
        }
        if(sizes.size>8)record('type-scale',document.body,'字号层级超过八档')
        if(radii.size>5)record('radius-scale',document.body,'圆角层级较多')
        return {issues,styles:{sizes:[...sizes],radii:[...radii],colors:[...colors]}}
      })
      results.push({width,...data})
      await page.close()
    }
  } finally {await browser.close()}
  return results
}

if(import.meta.main)console.log(JSON.stringify(await quality(process.argv[2]),null,2))
