// Runs inside the audited document. Keep it independent of Node and the caller.
export function inspect() {
  const issues = [], textSizes = new Set(), families = new Set(), painted = new Set();
  const identified = new WeakMap();
  let uncertain = 0;

  function selector(el) {
    if (identified.has(el)) return identified.get(el);
    let value;
    if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) {
      value = '#' + CSS.escape(el.id);
    } else if (el === document.body) {
      value = 'body';
    } else {
      let i = 1;
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling) {
        if (s.localName === el.localName) i++;
      }
      value = selector(el.parentElement) + ' > ' + CSS.escape(el.localName) + ':nth-of-type(' + i + ')';
    }
    identified.set(el, value);
    return value;
  }

  function note(el, type, evidence, advice, fix = {}) {
    const key = type + ':' + selector(el);
    if (painted.has(key)) return;
    painted.add(key);
    const rect = el.getBoundingClientRect();
    issues.push({ type, selector: selector(el), evidence, advice, fix,
      box: [rect.left, rect.top, rect.width, rect.height].map(Math.round) });
  }
  function rgba(css) {
    if (!/^rgba?\(/.test(css)) return null;
    const [r, g, b, alpha = 1] = css.match(/[\d.]+/g).map(Number);
    return [r, g, b, alpha];
  }
  const mix = (ink, paper, t = ink[3]) => paper.map((v, i) => v + (ink[i] - v) * t);
  function paperBehind(el) {
    const stack = [];
    for (let p = el; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (style.opacity !== '1' || style.filter !== 'none' || style.mixBlendMode !== 'normal') return;
      if (stack.at(-1)?.[3] === 1) continue;
      const layer = rgba(style.backgroundColor);
      if (!layer || style.backgroundImage !== 'none') return;
      stack.push(layer);
    }
    return stack.reverse().reduce((paper, ink) => mix(ink, paper), [255, 255, 255]);
  }
  function luminance(rgb) {
    return rgb.reduce((sum, c, i) => {
      c /= 255;
      return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
  }
  function contrast(a, b) {
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  // Preserve the hue by finding the smallest interpolation toward black or white.
  function readable(ink, paper, threshold) {
    const target = contrast([0, 0, 0], paper) >= contrast([255, 255, 255], paper) ? 0 : 255;
    for (let step = 1; step <= 100; step++) {
      const rgb = mix([target, target, target], ink, step / 100).map(Math.round);
      if (contrast(rgb, paper) >= threshold) return 'rgb(' + rgb.join(' ') + ')';
    }
  }

  const isWide = document.documentElement.scrollWidth > innerWidth + 1;
  const overflowRoots = new Set();
  let level = 0;
  for (const el of document.querySelectorAll('body, body *')) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (style.visibility !== 'visible' || !rect.width || !rect.height || !el.checkVisibility({ opacityProperty: true })) continue;
    const size = parseFloat(style.fontSize);
    if (isWide && rect.right > innerWidth + 1 && rect.left >= -1 &&
        !el.parentElement.closest('[hidden]')) {
      let outer = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (overflowRoots.has(p) || getComputedStyle(p).overflowX !== 'visible') outer = true;
      }
      if (!outer) {
        overflowRoots.add(el);
        note(el, 'overflow', '超出右侧 ' + Math.ceil(rect.right - innerWidth) + 'px',
          '限制容器宽度，检查长词与图片。不要把正文直接裁掉。',
          { 'box-sizing': 'border-box', 'min-width': '0', 'max-width': '100%', 'overflow-wrap': 'anywhere' });
      }
    }

    if (el.matches('button, [role=button], a[href], input, textarea, select') && !el.matches(':disabled')) {
      const label = el.getAttribute('aria-label') || el.getAttribute('title') ||
        el.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.innerText).join('') ||
        el.innerText || el.labels?.[0]?.innerText || el.querySelector('img[alt]')?.alt ||
        (el.matches('[type=submit], [type=button]') && el.value);
      if (!label?.trim?.()) note(el, 'name', '交互控件缺少可读名称', '给它加上说明动作的文字或关联标签。');
      if (!el.matches('a, [type=checkbox], [type=radio]') && Math.min(rect.width, rect.height) < 40) {
        note(el, 'target', Math.round(rect.width) + ' × ' + Math.round(rect.height) + 'px',
          '放大点击区域并复查相邻控件是否挤在一起。', { 'min-height': '44px', 'min-width': '44px' });
      }
    }

    if (el.matches('img:not([alt])')) note(el, 'alt', '图片缺少 alt', '写出图片传达的内容，纯装饰图用空 alt。');
    if (el.matches('h1, h2, h3, h4, h5, h6')) {
      const current = Number(el.localName[1]);
      if (current > level + 1) note(el, 'outline', '标题层级从 ' + level + ' 跳到 ' + current, '按内容关系修正标题层级，字号交给 CSS。');
      level = current;
    }
    if (![...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.data.trim())) continue;
    textSizes.add(size);
    families.add(style.fontFamily.split(',')[0]);
    if (size < 13) note(el, 'type', '文字只有 ' + size + 'px', '先让信息在手机上读得清。', { 'font-size': '14px' });
    if (size < 22 && parseFloat(style.lineHeight) < size * 1.2 && el.innerText.length > 36) {
      note(el, 'leading', '长文本行距 ' + style.lineHeight, '给段落留出呼吸空间。', { 'line-height': '1.5' });
    }
    const paper = paperBehind(el), ink = rgba(style.color);
    if (!paper || !ink || !ink[3]) { uncertain++; continue; }
    const foreground = mix(ink, paper);
    const minimum = size >= 24 || (size >= 18.667 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const ratio = contrast(foreground, paper);
    if (ratio < minimum) note(el, 'contrast', ratio.toFixed(2) + '∶1，目标 ' + minimum + '∶1',
      '尽量保留原色相，提高文字与底色的亮度差。', { color: readable(foreground, paper, minimum) });
  }
  if (families.size > 3 || textSizes.size > 8) note(document.body, 'scale',
    families.size + ' 种首选字体，' + textSizes.size + ' 档字号', '合并功能相同的字级，保留主标题、正文和注释的层级。');
  if (isWide && !overflowRoots.size) note(document.body, 'reflow',
    '页面宽 ' + document.documentElement.scrollWidth + 'px，视口 ' + innerWidth + 'px', '检查未换行的长词和横向偏移。');
  return { issues, uncertain, width: document.documentElement.scrollWidth, fonts: [...families], sizes: [...textSizes] };
}
