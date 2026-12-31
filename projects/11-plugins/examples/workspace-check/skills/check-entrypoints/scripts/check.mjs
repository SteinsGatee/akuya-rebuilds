import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const root=process.argv[2]??'.';
const present=file=>existsSync(join(root,file));
const entries=[],missing=[];
if (present('package.json')) {
  const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
  const lock=['package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lock'].find(present);
  const manager={'pnpm-lock.yaml':'pnpm','yarn.lock':'yarn','bun.lock':'bun'}[lock]??'npm';
  if (!lock) missing.push('lockfile');
  for (const key of ['dev','start','build','test']) if (typeof pkg.scripts?.[key]==='string') entries.push(manager+' run '+key);
}
if (present('Cargo.toml')) entries.push('cargo test');
if (present('go.mod')) entries.push('go test ./...');
if (present('test.sh')) entries.push('sh test.sh');
if (!present('README.md')) missing.push('README.md');
if (!entries.length) missing.push('entrypoint');
console.log(JSON.stringify({entries,missing},null,2));
