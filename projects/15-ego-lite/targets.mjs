// Declarative locators only. No page-supplied expressions or cookie/storage access.
export const controls = [
  'button', 'a[href]', 'input:not([type=hidden])', 'select', 'textarea', '[role=button]',
  '[role=link]', '[role=tab]', '[contenteditable=true]', '[role=checkbox]', '[role=menuitem]',
  '[role=combobox]', '[role=radio]', '[role=switch]', '[role=textbox]', 'summary'
].join(',');
const sensitive = [
  'input[type=password]', 'input[type=file]', 'input[type=hidden]', '[autocomplete*=password i]',
  '[autocomplete*=one-time-code i]', '[autocomplete*=cc- i]'
].join(',');

export function locator(frame, search) {
  if (!search || typeof search !== 'object' || Array.isArray(search)) throw Error('需要定位条件');
  const { frame: _, index, ...fields } = search;
  const keys = Object.keys(fields).sort().join(',');
  if (Object.values(fields).some(value => typeof value !== 'string' || !value.trim())) throw Error('定位文字不能为空');
  let node;
  if (keys === 'name,role' || keys === 'role') node = frame.getByRole(fields.role,{name:fields.name,exact:true});
  else if (keys === 'label') node = frame.getByLabel(fields.label,{exact:true});
  else if (keys === 'text') node = frame.getByText(fields.text,{exact:true});
  else if (keys === 'placeholder') node = frame.getByPlaceholder(fields.placeholder,{exact:true});
  else if (keys === 'testId') node = frame.getByTestId(fields.testId);
  else throw Error('请给出 role 与可选 name，或 label、text、placeholder、testId 其中一种');
  if (index === undefined) return node;
  if (!Number.isInteger(index) || index < 0) throw Error('index 应为从零开始的序号');
  return node.nth(index);
}

export async function describe(handle) {
  return handle.evaluate((el, { controls, sensitive }) => {
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (
      tag === 'a' ? 'link' : tag === 'input' ? el.type : tag
    );
    const name = el.getAttribute('aria-label') ||
      el.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.innerText).join(' ') ||
      el.labels?.[0]?.innerText || (tag === 'input' ? el.placeholder : el.innerText) || el.title || '';
    const hidden = el.matches(sensitive) || !!el.closest('label')?.querySelector(sensitive);
    return {
      role, name: hidden ? '手动处理' : name.trim().slice(0, 120),
      enabled: el.matches(controls) && !hidden && !el.matches(':disabled,[aria-disabled=true]'),
      ...(tag === 'select' && !hidden && { choices: [...el.options].slice(0, 50).map(o => o.label) }),
      ...(el.matches('input[type=radio],input[type=checkbox]') && { checked: el.checked })
    };
  }, { controls, sensitive });
}
