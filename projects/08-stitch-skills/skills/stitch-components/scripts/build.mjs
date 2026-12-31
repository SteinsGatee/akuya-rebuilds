import { chromium } from 'playwright-core';
import { realpath,writeFile,mkdir,copyFile } from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Turn the rendered DOM into a typed data tree. Generated components never evaluate incoming HTML.
export async function build(files,out) {
  const browser=await chromium.launch({channel:'chrome'});
  const screens=[];
  try {
    for (const path of files) {
      const url=pathToFileURL(await realpath(path)).href;
      const page=await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844}});
      await page.route('**/*',route=>route.request().url()===url?route.continue():route.abort());
      await page.goto(url);
      const screen=await page.evaluate(()=>{
        const safe = new Set('div span section main header footer nav article aside strong em b i p h1 h2 h3 h4 h5 h6 ul ol li label input textarea button a img table thead th tbody tr td form small br select option'.split(' '));
        const skip = new Set(['script','style','noscript','iframe','object','embed','meta','link','template']);
        const tracked = ['color','backgroundColor','fontSize','fontWeight','lineHeight','letterSpacing','textAlign',
          'paddingLeft','paddingRight','paddingTop','paddingBottom','marginTop','marginBottom','borderRadius',
          'borderColor','borderWidth','borderStyle','flexDirection','alignItems','justifyContent','gap'];
        let serial=0;
        const actions=[];
        function convert(node) {
          if (node.nodeType===Node.TEXT_NODE) {
            const value=node.textContent.replace(/\s+/g,' ');
            return value.trim()?value:null;
          }
          if (!(node instanceof HTMLElement)||skip.has(node.localName)||node.matches('[hidden],input[type=hidden],input[type=password]')) return null;
          const computed=getComputedStyle(node);
          if (computed.display==='none'||computed.visibility==='hidden') return null;
          const tag=safe.has(node.localName)?node.localName:'div';
          const web={},native={};
          if (['flex','grid','inline-flex'].includes(computed.display)) web.display=computed.display;
          if (computed.display==='grid') web.gridTemplateColumns=computed.gridTemplateColumns;
          for (const key of tracked) {
            const value=computed[key];
            if (!value||['normal','none','0px','auto','rgba(0, 0, 0, 0)'].includes(value)) continue;
            if (['flexDirection','alignItems','justifyContent','gap'].includes(key)&&!web.display) continue;
            web[key]=value;
            if (key==='textAlign'&& !['center','right','left','justify'].includes(value)) continue;
            if (key==='borderStyle'&&!['solid','dashed','dotted'].includes(value)) continue;
            if (['alignItems','justifyContent'].includes(key)&&!['center','flex-start','flex-end','space-around','space-between','space-evenly','stretch'].includes(value)) continue;
            native[key]=value.endsWith('px')?Number.parseFloat(value):value;
          }
          const attr={};
          for(const field of ['aria-label','role','title','alt','placeholder','type','id','name']) {
            if (node.hasAttribute(field)) attr[field]=node.getAttribute(field);
          }
          if (tag==='img'&&/^data:image\/(?:png|jpeg|webp);base64,/i.test(node.src)) {
            attr.src=node.src; native.width=node.width; native.height=node.height;
          }
          const action=['button','a','input','textarea','select'].includes(tag)?'action-'+ ++serial : null;
          if(action) actions.push({action,tag,label:attr['aria-label']||attr.placeholder||node.innerText||node.name||''});
          const children=['input','img','br','textarea'].includes(tag)?[]:[...node.childNodes].map(convert).filter(Boolean);
          return {tag,web,native,attr,action,children};
        }
        const root=convert(document.body);
        return {title:document.title,root,actions};
      });
      screens.push(screen);
      await page.close();
    }
  } finally {await browser.close();}
  await mkdir(out);
  await writeFile(join(out,'screens.mjs'),'export default '+JSON.stringify(screens,null,2)+';\n');
  await copyFile(new URL('./components.mjs',import.meta.url),join(out,'components.mjs'));
  await writeFile(join(out,'actions.json'),JSON.stringify(screens.map(s=>s.actions),null,2)+'\n');
  return screens;
}

if(import.meta.main) {
  const [out,...files]=process.argv.slice(2);
  if (!out||!files.length) throw Error('用法  node build.mjs <新输出目录> <HTML 文件...>');
  console.log('已转换',(await build(files,out)).length,'页');
}
