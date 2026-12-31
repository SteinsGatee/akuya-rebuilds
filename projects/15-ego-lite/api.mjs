// Direct API for a trusted local program. No endpoint accepts JavaScript source.
import { Cabinet } from './browser.mjs';
import { steps, validate } from './actions.mjs';

export async function withSpace(name, task) {
  if (typeof task !== 'function') throw TypeError('请传入本地函数');
  const cabinet = await Cabinet.open(name);
  let active = true;

  async function execute(action, input) {
    if (!active) throw Error('空间已关闭');
    validate(action,input);
    return cabinet.execute(action,input);
  }

  function tab(id) {
    const call = (action, args={})=>execute(action,{tab:id,...args});
    const act = async (action, target, extra={})=>{
      const {ref} = await call('locate',{by:target});
      return call(action,{ref,...extra});
    };
    return Object.freeze({
      id,
      read:()=>call('snapshot'),
      navigate:url=>call('navigate',{url}),
      reload:()=>call('reload'),
      back:()=>call('back'),
      forward:()=>call('forward'),
      activate:()=>call('activate'),
      close:()=>call('close'),
      scroll:pixels=>call('scroll',{pixels}),
      waitFor:(by,state='visible',timeoutMs=8000)=>call('wait_for',{by,state,timeoutMs}),
      waitURL:(url,timeoutMs=8000)=>call('wait_url',{url,timeoutMs}),
      click:target=>act('click',target),
      doubleClick:target=>act('dblclick',target),
      hover:target=>act('hover',target),
      fill:(target,text)=>act('fill',target,{text}),
      select:(target,label)=>act('select',target,{label}),
      check:(target,value=true)=>act(value?'check':'uncheck',target),
      press:(target,key)=>act('press',target,{key}),
      capture:(filename,fullPage=false)=>call('capture',{filename,fullPage}),
      screenshot:async(fullPage=false)=>Buffer.from((await call('screenshot',{fullPage})).image,'base64'),
      download:(target,filename)=>act('download',target,{filename})
    });
  }

  const space = Object.freeze({
    open:async url=>tab((await execute('open',{url})).tab),
    tabs:async()=> (await execute('tabs',{})).tabs,
    tab,
    run:plan=>{
      if (!active) throw Error('空间已关闭');
      return steps(cabinet,plan);
    }
  });
  try {
    return await task(space);
  } finally {
    active = false;
    await cabinet.close();
  }
}
