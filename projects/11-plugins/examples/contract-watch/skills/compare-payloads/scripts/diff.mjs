import { readFileSync } from 'node:fs';

function fields(value, path = '$', index = new Map()) {
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (!index.has(path)) index.set(path, new Set());
  index.get(path).add(kind);
  if (kind === 'array') for (const item of value) fields(item, path + '[]', index);
  if (kind === 'object') {
    for (const [key, item] of Object.entries(value)) {
      const segment = /^[a-zA-Z_]\w*$/.test(key) ? '.' + key : '[' + JSON.stringify(key) + ']';
      fields(item, path + segment, index);
    }
  }
  return index;
}

export function compare(old, latest) {
  const a = fields(old), b = fields(latest), changes = [];
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const before = [...(a.get(path) ?? [])].sort(), after = [...(b.get(path) ?? [])].sort();
    if (before.join() !== after.join()) changes.push({
      path, kind: !before.length ? 'added' : !after.length ? 'missing' : 'type', before, after
    });
  }
  return changes;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2) throw Error('需要旧样本和新样本的路径');
    const diff = compare(...args.map(file => JSON.parse(readFileSync(file, 'utf8'))));
    console.log(JSON.stringify(diff, null, 2));
    if (diff.length) process.exitCode = 1;
  } catch (e) {
    console.error(e.code ?? '请检查输入路径和 JSON 格式');
    process.exitCode = 2;
  }
}
