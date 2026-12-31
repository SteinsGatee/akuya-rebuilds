import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { controls, describe, locator } from './targets.mjs';
import { outputFile, saveDownload, savePNG } from './files.mjs';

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
  return { directory, exports:join(root, 'exports'), origins: new Set(data.origins) };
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

function safeUrl(url) {
  const u = new URL(url);
  return u.protocol === 'about:' ? u.href : u.origin + u.pathname;
}

export class Cabinet {
  #tabs = new Map();
  #next = 0;
  #refs = new Map();
  #serial = 0;

  #frames = new WeakMap();
  #nextFrame = 0;

  static async open(name, visible = false) {
    const { directory, exports, origins } = readSpace(name);
    const context = await chromium.launchPersistentContext(directory, {
      channel: 'chrome', headless: !visible, acceptDownloads: true, serviceWorkers: 'block',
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
      return new Cabinet(context, origins, blank, exports);
    } catch (error) {
      await context.close();
      throw error;
    }
  }

  constructor(context, origins, blank, exports) {
    this.exports = exports;
    this.context = context;
    this.origins = origins;
    this.blank = blank;
    context.on('page', page => this.#register(page));
  }

  #register(page) {
    for (const [id, p] of this.#tabs) if (p === page) return id;
    const id = 't' + ++this.#next;
    this.#tabs.set(id, page);
    page.on('framenavigated', frame => this.#clear(id, frame === page.mainFrame() ? null : frame));
    page.on('framedetached', frame => this.#clear(id, frame));
    page.on('close', () => { this.#tabs.delete(id); this.#clear(id); });
    return id;
  }

  #clear(tab, frame = null) {
    for (const [ref, entry] of this.#refs) {
      if (entry.tab === tab && (!frame || frame === entry.frame)) {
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

  #frameId(frame) {
    if (!frame.parentFrame()) return 'main';
    if (!this.#frames.has(frame)) this.#frames.set(frame, 'f' + ++this.#nextFrame);
    return this.#frames.get(frame);
  }

  #allowed(frame) {
    if (!frame || frame.isDetached()) return false;
    for (let f = frame; f; f = f.parentFrame()) {
      if (f.parentFrame() && ['about:blank', 'about:srcdoc'].includes(f.url())) continue;
      if (!permitted(f.url(), this.origins)) return false;
    }
    return true;
  }

  #find(page, by) {
    const frame = page.frames().find(f => this.#frameId(f) === (by?.frame ?? 'main'));
    if (!this.#allowed(frame)) throw Error('子页面已关闭或没有授权');
    return { frame, node: locator(frame, by) };
  }

  async #remember(tab, frame, handle) {
    const info = await describe(handle);
    if (!this.#allowed(frame)) throw Error('子页面已变化，请重新 snapshot');
    const ref = info.enabled ? 'e' + ++this.#serial : null;
    if (ref) this.#refs.set(ref, { tab, frame, handle });
    else await handle.dispose();
    return { ...info, frame: this.#frameId(frame), ref };
  }

  async #snapshot(tab) {
    const page = this.#page(tab);
    this.#clear(tab);
    const items = [], frames = [];
    let text = '', truncated = false;
    for (const frame of page.frames()) {
      if (!this.#allowed(frame)) continue;
      if (frame.parentFrame()) {
        const host = await frame.frameElement();
        const visible = await host.isVisible();
        await host.dispose();
        if (!visible) continue;
      }
      const id = this.#frameId(frame);
      const body = await frame.locator('body').innerText();
      if (!this.#allowed(frame)) throw Error('页面已变化，请重新 snapshot');
      const part = id === 'main' ? body : '\n[' + id + '] ' + body;
      if (part.length + text.length > 6000) truncated = true;
      text += part.slice(0, 6000 - text.length);
      frames.push({ id, parent: frame.parentFrame() ? this.#frameId(frame.parentFrame()) : null,
        url: safeUrl(frame.url()) });
      const handles = await frame.locator(controls).elementHandles();
      for (const handle of handles) {
        if (items.length >= 100) { truncated = true; await handle.dispose(); continue; }
        if (!await handle.isVisible()) { await handle.dispose(); continue; }
        items.push(await this.#remember(tab, frame, handle));
      }
    }
    check(page.url(), this.origins);
    return { tab, url:safeUrl(page.url()), title:await page.title(), text, items, frames, truncated };
  }

  async #screenshot(page, fullPage) {
    const mask = [];
    for (const frame of page.frames()) {
      if (this.#allowed(frame)) mask.push(frame.locator('input,textarea,[contenteditable=true]'));
      else if (frame.parentFrame()) mask.push(frame.parentFrame().locator('iframe'));
    }
    const bytes = await page.screenshot({ type:'png', mask, fullPage, animations:'disabled' });
    check(page.url(), this.origins);
    return bytes;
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
    if (action === 'screenshot' || action === 'capture') {
      const bytes = await this.#screenshot(page, args.fullPage ?? false);
      if (action === 'capture') return { tab, ...savePNG(this.exports, args.filename, bytes) };
      return { tab, image: bytes.toString('base64') };
    }
    if (action === 'locate' || action === 'wait_for') {
      const { frame, node } = this.#find(page, args.by);
      const state = action === 'wait_for' ? args.state ?? 'visible' : 'visible';
      await node.waitFor({ state, timeout:args.timeoutMs ?? 8000 });
      if (action === 'wait_for') return this.#snapshot(tab);
      const handle = await node.elementHandle();
      const item = await this.#remember(tab, frame, handle);
      if (!item.ref) throw Error('此控件没有操作权限或需要手动处理');
      return {tab, ...item};
    }
    if (action === 'wait_url') {
      check(args.url, this.origins);
      await page.waitForURL(url => safeUrl(url.href) === safeUrl(args.url), { timeout:args.timeoutMs ?? 8000 });
      return this.#snapshot(tab);
    }
    if (action === 'scroll') {
      await page.mouse.wheel(0, args.pixels);
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const position = await page.evaluate(() => ({ top:scrollY, height:document.documentElement.scrollHeight }));
      return { ...await this.#snapshot(tab), position };
    }
    if (action === 'navigate' || action === 'reload' || action === 'forward' || action === 'activate') {
      if (action === 'navigate') {
        check(args.url, this.origins);
        await page.goto(args.url, {waitUntil:'domcontentloaded'});
      } else if (action === 'reload') await page.reload({waitUntil:'domcontentloaded'});
      else if (action === 'forward') await page.goForward({waitUntil:'domcontentloaded'});
      else await page.bringToFront();
      return this.#snapshot(tab);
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
    if (!this.#allowed(entry.frame) || !(await describe(handle)).enabled) throw Error('此控件需要手动处理');
    switch (action) {
      case 'download': {
        outputFile(this.exports, args.filename);
        const [download] = await Promise.all([page.waitForEvent('download'), handle.click()]);
        const saved = await saveDownload(this.exports, args.filename, download, url => permitted(url, this.origins));
        return { ...await this.#snapshot(tab), ...saved };
      }
      case 'check': await handle.check(); break;
      case 'uncheck': await handle.uncheck(); break;
      case 'hover': await handle.hover(); break;
      case 'dblclick': await handle.dblclick(); break;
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
