import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function profile(name) {
  if (!/^[a-z][a-z0-9-]{0,47}$/.test(name ?? '')) throw Error('空间名限小写字母开头，可用数字和短横线');
  const root = join(homedir(), '.tab-cabinet');
  mkdirSync(root, { mode: 0o700, recursive: true });
  if (!lstatSync(root).isDirectory()) throw Error('空间根目录应为真实目录');
  return join(root, name);
}

export function createSpace(name, origins) {
  if (!origins.length) throw Error('请显式指定至少一个授权站点');
  const sites = origins.map(value => {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash) throw Error('仅接受完整站点来源，例如 https://example.com');
    return url.origin;
  });
  const path = profile(name);
  mkdirSync(path, { mode: 0o700 });
  mkdirSync(join(path, 'chrome'), { mode: 0o700 });
  writeFileSync(join(path, 'space.json'), JSON.stringify({ name, origins: [...new Set(sites)] }, null, 2) + '\n',
    { mode: 0o600, flag: 'wx' });
}

export function readSpace(name) {
  const root = profile(name);
  const directory = join(root, 'chrome');
  const file = join(root, 'space.json');
  if (!lstatSync(root).isDirectory() || !lstatSync(directory).isDirectory() || !lstatSync(file).isFile()) {
    throw Error('需要由 new 创建的独立空间');
  }
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (name !== data.name || !Array.isArray(data.origins) || !data.origins.length) throw Error('空间配置无效');
  return { directory, origins: new Set(data.origins) };
}

function permitted(url, origins) {
  try {
    const u = new URL(url);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password && origins.has(u.origin);
  } catch { return false; }
}

function check(url, origins) {
  if (!permitted(url, origins)) throw Error('此页面不在空间授权范围内');
}

export async function login(name, url, wait) {
  const { directory, origins } = readSpace(name);
  check(url, origins);
  const ctx = await chromium.launchPersistentContext(directory, {
    channel: 'chrome', headless: false, acceptDownloads: false, viewport: null
  });
  try {
    await (ctx.pages()[0] || await ctx.newPage()).goto(url, { waitUntil: 'domcontentloaded' });
    await wait();
  } finally { await ctx.close(); }
}

const controls = [
  'button','a[href]','input:not([type=hidden])','select','textarea','[role=button]',
  '[role=link]','[role=tab]','[contenteditable=true]','[role=checkbox]'
].join(',');
const sensitive = [
  'input[type=password]', 'input[type=file]', '[autocomplete*=password]',
  '[autocomplete*=one-time-code]', '[autocomplete*=cc-]'
].join(',');

function safeUrl(url) {
  const u = new URL(url);
  return u.origin + u.pathname;
}

async function describe(el, sensitive) {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role') || (
    tag === 'a' ? 'link' : tag === 'input' ? el.type : tag
  );
  const name = el.getAttribute('aria-label') ||
    el.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.innerText).join(' ') ||
    el.labels?.[0]?.innerText || (tag === 'input' ? el.placeholder : el.innerText) || el.title || '';
  const hidden = el.matches(sensitive);
  return {
    role, name: hidden ? '手动处理' : name.trim().slice(0, 120),
    enabled: !hidden && !el.matches(':disabled,[aria-disabled=true]'),
    ...(tag === 'select' && { choices: [...el.options].slice(0, 50).map(o => o.label) })
  };
}

export class Cabinet {
  #tabs = new Map();
  #next = 0;
  #refs = new Map();
  #serial = 0;

  static async open(name) {
    const { directory, origins } = readSpace(name);
    const context = await chromium.launchPersistentContext(directory, {
      channel: 'chrome', headless: true, acceptDownloads: false, serviceWorkers: 'block',
      viewport: { width: 1280, height: 800 }
    });
    try {
      context.setDefaultTimeout(8000);
      await context.route('**/*', route => permitted(route.request().url(), origins)
        ? route.continue() : route.abort('blockedbyclient'));
      await context.routeWebSocket('**/*', route => {
        const url = route.url().replace(/^ws/, 'http');
        if (permitted(url, origins)) route.connectToServer();
        else route.close();
      });
      // Do not reuse tabs that may have been open during manual sign-in.
      const previous = context.pages();
      const blank = await context.newPage();
      await Promise.all(previous.map(page => page.close()));
      return new Cabinet(context, origins, blank);
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  constructor(context, origins, blank) {
    this.context = context;
    this.origins = origins;
    this.blank = blank;
    context.on('page', page => this.#register(page));
  }

  #register(page) {
    for (const [id, p] of this.#tabs) if (p === page) return id;
    const id = 't' + ++this.#next;
    this.#tabs.set(id, page);
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) this.#clear(id);
    });
    page.on('close', () => { this.#tabs.delete(id); this.#clear(id); });
    return id;
  }

  #clear(tab) {
    for (const [ref, entry] of this.#refs) {
      if (entry.tab === tab) {
        this.#refs.delete(ref);
        entry.handle.dispose().catch(() => {});
      }
    }
  }

  #page(id) {
    const page = this.#tabs.get(id);
    if (!page) throw Error('未知标签页，请先执行 tabs');
    check(page.url(), this.origins);
    return page;
  }

  async #snapshot(tab) {
    const page = this.#page(tab);
    this.#clear(tab);
    const items = [];
    const handles = await page.locator(controls).elementHandles();
    for (const handle of handles) {
      if (!(await handle.isVisible()) || items.length >= 100) { await handle.dispose(); continue; }
      const info = await handle.evaluate(describe, sensitive);
      const ref = 'e' + ++this.#serial;
      if (info.enabled) this.#refs.set(ref, { tab, handle });
      else await handle.dispose();
      items.push({ ...info, ref: info.enabled ? ref : null });
    }
    const text = await page.locator('body').innerText();
    check(page.url(), this.origins);
    return { tab, url: safeUrl(page.url()), title: await page.title(), text: text.slice(0, 6000), items,
      truncated: text.length > 6000 || handles.length > 100 };
  }

  async execute(action, args = {}) {
    if (action === 'open') {
      check(args.url, this.origins);
      const page = await this.context.newPage();
      const id = this.#register(page);
      try {
        await page.goto(args.url, { waitUntil: 'domcontentloaded' });
        return await this.#snapshot(id);
      } catch (e) {
        await page.close();
        throw e;
      }
    }
    if (action === 'tabs') {
      const tabs = [];
      for (const [tab, page] of this.#tabs) {
        if (permitted(page.url(), this.origins)) tabs.push({ tab, url: safeUrl(page.url()), title: await page.title() });
        else tabs.push({ tab, blocked: true });
      }
      return { tabs };
    }
    const tab = args.tab;
    if (action === 'close') {
      const page = this.#tabs.get(tab);
      if (!page) throw Error('未知标签页');
      await page.close();
      return { closed: tab };
    }
    const page = this.#page(tab);
    if (action === 'snapshot') return this.#snapshot(tab);
    if (action === 'screenshot') {
      const bytes = await page.screenshot({ type: 'png', mask: [page.locator('input,textarea,[contenteditable=true],iframe')] });
      check(page.url(), this.origins);
      return { image: bytes.toString('base64') };
    }
    if (action === 'wait') {
      if (!args.text?.trim()) throw Error('请指定等待的文字');
      await page.getByText(args.text, { exact: false }).first().waitFor({ state: 'visible' });
      return this.#snapshot(tab);
    }
    if (action === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded' });
      return this.#snapshot(tab);
    }
    const entry = this.#refs.get(args.ref);
    if (!entry || entry.tab !== tab) throw Error('控件引用无效或已过期，请重新 snapshot');
    const handle = entry.handle;
    if (!(await handle.evaluate(describe, sensitive)).enabled) throw Error('此控件需要手动处理');
    switch (action) {
      case 'click': await handle.click(); break;
      case 'fill': await handle.fill(args.text); break;
      case 'select': await handle.selectOption({ label: args.label }); break;
      case 'press':
        if (!['Enter','Escape','ArrowUp','ArrowDown','Tab','Space'].includes(args.key)) throw Error('不支持此按键');
        await handle.press(args.key);
        break;
      default: throw Error('未知操作');
    }
    if (page.isClosed()) return { closed: tab };
    return this.#snapshot(tab);
  }

  async close() { await this.context.close(); }
}
