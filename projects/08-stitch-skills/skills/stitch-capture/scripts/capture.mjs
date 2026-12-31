import { chromium } from 'playwright-core';
import { realpath,writeFile } from 'node:fs/promises';
import { dirname,relative,isAbsolute } from 'node:path';
import { pathToFileURL,fileURLToPath } from 'node:url';

export async function capture(source, output) {
  const local = !/^https?:/.test(source);
  const target = local ? pathToFileURL(await realpath(source)) : new URL(source);
  if (!local && !['localhost','127.0.0.1','[::1]'].includes(target.hostname)) throw Error('请提供本地预览服务或可信 HTML 文件');
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce',serviceWorkers:'block'});
    await page.route('**/*',async route=>{
      const u = new URL(route.request().url());
      if (!local && u.origin === target.origin) return route.continue();
      if (local && u.protocol==='file:') {
        const path = relative(dirname(fileURLToPath(target)),fileURLToPath(u));
        if (!isAbsolute(path) && !path.startsWith('..')) return route.continue();
      }
      return route.abort();
    });
    const response = await page.goto(target.href,{waitUntil:'load'});
    if (response && !response.ok()) throw Error('HTTP ' + response.status());
    const snapshot = await page.evaluate(async()=>{
      await document.fonts.ready;
      const attrs = new Set(['id','class','alt','role','title','placeholder','name','type','for','lang','dir','width','height']);
      const skip = new Set(['script','style','link','noscript','template','iframe','object','embed','base','meta','audio','video','source']);
      const styles = ['display','position','top','right','bottom','left','box-sizing','color','background-color','border',
        'margin','padding','gap','font-size','line-height','font-style','font-weight','font-family','text-align',
        'letter-spacing','white-space','box-shadow','border-radius','grid-template-columns','grid-template-rows',
        'align-items','justify-content','flex-direction','flex-wrap','min-height','max-width','width','height','overflow'];
      const warnings=[];
      function copy(input) {
        if (input.nodeType === Node.TEXT_NODE) return document.createTextNode(input.textContent);
        if (!(input instanceof HTMLElement) || skip.has(input.localName) ||
            input.matches('[hidden],[aria-hidden=true],input[type=hidden],input[type=password]')) return null;
        const css = getComputedStyle(input);
        if (css.display==='none'||css.visibility==='hidden') return null;
        const tag = input.tagName.toLowerCase();
        if (tag.includes('-')) return copyGroup(input,'div',css);
        const output = copyGroup(input, tag==='canvas'?'img':tag, css);
        if (tag==='img'||tag==='canvas') {
          try {
            const canvas=document.createElement('canvas');
            canvas.width=input.naturalWidth||input.width; canvas.height=input.naturalHeight||input.height;
            canvas.getContext('2d').drawImage(input,0,0);
            output.src=canvas.toDataURL('image/png');
          } catch {warnings.push('有图片无法内嵌，请检查原图权限或另行提供素材');}
        }
        return output;
      }
      function copyGroup(input,tag,css) {
        const output=document.createElement(tag);
        for(const attr of input.attributes) if(attrs.has(attr.name)||attr.name.startsWith('aria-')) {
          output.setAttribute(attr.name,attr.value);
        }
        for(const key of styles) {
          const value=css.getPropertyValue(key);
          if (value&&!/url\s*\(/i.test(value)) output.style.setProperty(key,value);
        }
        if (!['input','textarea','canvas'].includes(tag) && !input.isContentEditable) {
          for(const sub of input.childNodes) {
            const child=copy(sub);
            if(child) output.append(child);
          }
        }
        return output;
      }
      const body=copy(document.body);
      const title=document.createElement('title');
      title.textContent=document.title;
      const rules="default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
      return {warnings,html:'<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
        '<meta http-equiv="Content-Security-Policy" content="'+rules+'">'+title.outerHTML+'</head>'+body.outerHTML+'</html>'};
    });
    await writeFile(output,snapshot.html,{flag:'wx'});
    return {output,warnings:snapshot.warnings};
  } finally {await browser.close();}
}
if (import.meta.main) {
  const [source,output]=process.argv.slice(2);
  if (!source||!output) throw Error('用法  node capture.mjs <本地 HTML 或本机预览地址> <新 HTML>');
  console.log(await capture(source,output));
}
