import { chromium } from 'playwright-core';
import { mkdir, writeFile, realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { inspect } from './inspect.mjs';

const views = [
  { name: 'desktop', width: 1366, height: 900, query: '(min-width: 761px)' },
  { name: 'phone', width: 390, height: 844, query: '(max-width: 760px)' },
];

function patch(view, issues) {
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
  return '@media ' + view.query + ' {\n' + css.join('\n') + '\n}\n';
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

export async function audit(target, output) {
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
      const before = await page.evaluate(inspect);
      await page.screenshot({ path: join(output, view.name + '-before.png'), fullPage: true, animations: 'disabled' });
      pages.push({ page, view, before });
    }
    const css = pages.map(({ view, before }) => patch(view, before.issues)).join('\n');
    const result = [];
    for (const { page, view, before } of pages) {
      if (css) await page.addStyleTag({ content: css });
      await page.screenshot({ path: join(output, view.name + '-after.png'), fullPage: true, animations: 'disabled' });
      const after = await page.evaluate(inspect);
      result.push({ name: view.name, width: view.width, before, after });
    }
    await writeFile(join(output, 'candidate.css'), css);
    await writeFile(join(output, 'report.md'), comparison(result));
    await writeFile(join(output, 'report.json'), JSON.stringify(result, null, 2) + '\n');
    return result;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const [target, output] = process.argv.slice(2);
  if (!target || !output) {
    console.error('用法  node redline.mjs <本地 HTML 或 URL> <报告目录>');
    process.exitCode = 2;
  } else {
    try {
      const result = await audit(target, output);
      for (const view of result) console.log(view.width + 'px', view.before.issues.length, '→', view.after.issues.length);
      console.log(join(output, 'report.md'));
    } catch (e) {
      console.error(e.message);
      process.exitCode = 1;
    }
  }
}
