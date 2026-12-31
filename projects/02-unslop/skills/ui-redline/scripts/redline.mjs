import { chromium } from 'playwright-core';
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { story } from './story.mjs';
import { direction } from './direction.mjs';
import { inspect } from './inspect.mjs';

const views = [
  { name: 'desktop', width: 1366, height: 900, query: '(min-width: 761px)' },
  { name: 'phone', width: 390, height: 844, query: '(max-width: 760px)' },
];

function patch(view, issues, motion) {
  const rules = new Map();
  for (const { selector, fix } of issues) {
    if (!Object.keys(fix).length) continue;
    rules.set(selector, { ...rules.get(selector), ...fix });
  }
  if (!rules.size) return '';
  const css = [...rules].map(([s, values]) => {
    const body = Object.entries(values).map(([k, v]) => '    ' + k + ': ' + v + ' !important;').join('\n');
    return '  ' + s + ' {\n' + body + '\n  }';
  });
  return '@media ' + view.query + (motion ? ' and (prefers-reduced-motion: reduce)' : '') + ' {\n' + css.join('\n') + '\n}\n';
}

function comparison(views) {
  const lines = ['# 页面校样', '', '先对照截图，再挑选 [候选 CSS](./candidate.css) 中适合当前组件的规则。', ''];
  for (const { name, before, after, width } of views) {
    lines.push('## ' + width + 'px', '',
      '检测点由 ' + before.issues.length + ' 项变到 ' + after.issues.length + ' 项，另有 ' +
      after.uncertain + ' 处颜色需看图复核。', '',
      '| 原页面 | 应用候选样式 |', '| --- | --- |',
      '| ![原图](' + name + '-before.png) | ![预览](' + name + '-after.png) |', '');
    const key = issue => JSON.stringify([issue.type, issue.selector]);
    const old = new Set(before.issues.map(key)), current = new Set(after.issues.map(key));
    for (const item of [...before.issues, ...after.issues.filter(i => !old.has(key(i)))]) {
      const state = !current.has(key(item)) ? '已消除' : !old.has(key(item)) ? '新增' : '待处理';
      const safe = item.selector.replaceAll('`', '\\`').replaceAll('<', '&lt;');
      lines.push('- **' + state + '** `' + safe + '` · ' + item.evidence + '。' + item.advice);
    }
    lines.push('');
  }
  return lines.join('\n');
}

const passes = [
  ['调整间距与点击区域',['target','rhythm-padding','rhythm-border-radius']],
  ['修正文字与底色的对比',['contrast']],
  ['调整正文与层级',['type','leading','measure']],
  ['收回越界的布局',['overflow']],
  ['响应减少动态效果的设置',['motion']]
];

async function saveCopy(target, file, css) {
  if (/^https?:/.test(target) || !/\.html?$/i.test(file) ||
      dirname(resolve(file)) !== dirname(resolve(target))) {
    throw Error('副本仅支持原 HTML 旁的新 .html 文件，以保留相对资源路径');
  }
  const input = await readFile(target,'utf8');
  const style = '\n<style data-ui-redline>\n'+css.replaceAll(/<\/style/gi,'<\\/style')+'</style>\n';
  const at = input.search(/<\/head\s*>|<body[\s>]|<\/body\s*>/i);
  const output = at === -1 ? input + style : input.slice(0, at)+style+input.slice(at);
  await writeFile(file,output,{flag:'wx'});
}

export async function audit(target, output, options = {}) {
  const url = /^https?:\/\//.test(target) ? target : pathToFileURL(await realpath(target)).href;
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const pages = [];
    for (const view of views) {
      const page = await browser.newPage({
        viewport: { width: view.width, height: view.height }, reducedMotion: 'reduce',
        hasTouch: view.name === 'phone', bypassCSP: false
      });
      const response = await page.goto(url, { waitUntil: 'load' });
      if (response && !response.ok()) throw new Error('HTTP ' + response.status());
      await page.evaluate(() => document.fonts.ready);
      const before = await page.evaluate(inspect, options.selector);
      await page.screenshot({ path: join(output, view.name + '-before.png'), fullPage: true, animations: 'disabled' });
      pages.push({ page, view, before, current:before });
    }
    const shots = [], styles = [], progress = [];
    async function collect(title) {
      const count = pages.reduce((n,p)=>n+p.current.issues.length,0);
      progress.push({title,count});
      if (options.story) {
        const images = await Promise.all(pages.map(async ({page})=>
          (await page.screenshot({animations:'disabled'})).toString('base64')));
        shots.push({title,count,subject:pages[0].before.profile.subject,images});
      }
    }
    await collect('原始界面');
    for (const [title, types] of passes) {
      const css = pages.map(({view,current})=>
        patch(view, current.issues.filter(issue=>types.includes(issue.type)), types.includes('motion'))
      ).filter(Boolean).join('\n');
      if (!css) continue;
      styles.push(css);
      for (const item of pages) {
        await item.page.addStyleTag({content:css});
        await item.page.evaluate(()=>document.fonts.ready);
        item.current = await item.page.evaluate(inspect,options.selector);
      }
      await collect(title);
    }
    const css = styles.join('\n');
    const result = [];
    for (const {page,view,before,current:after} of pages) {
      await page.screenshot({path:join(output, view.name+'-after.png'),fullPage:true,animations:'disabled'});
      result.push({name:view.name,width:view.width,before,after});
    }
    await collect('复核改动');
    if (options.story) await story(browser,shots,join(output,'story.mp4'));
    if (options.copy) await saveCopy(target,options.copy,css);
    await writeFile(join(output,'direction.md'),direction(result));
    await writeFile(join(output,'passes.json'),JSON.stringify(progress,null,2)+'\n');
    await writeFile(join(output, 'candidate.css'), css);
    await writeFile(join(output, 'report.md'), comparison(result));
    await writeFile(join(output, 'report.json'), JSON.stringify(result, null, 2) + '\n');
    return result;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  try {
    const {positionals,values} = parseArgs({allowPositionals:true,options:{
      story:{type:'boolean'}, copy:{type:'string'}, selector:{type:'string'}
    }});
    if (positionals.length !== 2) throw Error('用法  node redline.mjs <本地 HTML 或 URL> <报告目录> [--selector "#cart"] [--copy 新副本.html] [--story]');
    const [target,output] = positionals;
    const result = await audit(target,output,values);
    for (const view of result) console.log(view.width+'px',view.before.issues.length,'→',view.after.issues.length);
    console.log(join(output,'report.md'));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
