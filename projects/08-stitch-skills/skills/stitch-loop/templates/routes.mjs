export function planFor(screens,site) {
  if (screens.length!==site.pages.length) throw Error('屏幕数量与清单不符')
  return site.pages.map((page,index)=>{
    const actions=screens[index].actions
    const routes={},missing=[]
    for(const [label,id] of Object.entries(page.links)) {
      const target=site.pages.findIndex(p=>p.id===id)
      if(target<0)throw Error('未找到目标 '+id)
      const choices=actions.filter(a=>['button','a'].includes(a.tag)&&a.label===label)
      if(choices.length>1)throw Error('同名动作必须先区分用途 '+label)
      if(choices.length===1)routes[choices[0].action]=target
      else missing.push({label,target})
    }
    return {id:page.id,title:page.title,routes,missing}
  })
}
