import {execFileSync} from 'node:child_process';

const [repo,base,head] = process.argv.slice(2);
if (!repo || !base || !head) throw Error('请提供仓库、旧版本和新版本');
const git = (...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
const commit = revision=>git('rev-parse','--verify','--end-of-options',revision+'^{commit}').trim();
const start=commit(base),end=commit(head);
const changes=git('diff','--name-status','--no-renames','-z',start,end,'--').split('\0');
const groups = Object.create(null);
for (let i=0;i+1<changes.length;i+=2) {
  const file=changes[i+1];
  const folder=file.includes('/')?file.split('/')[0]:'.';
  (groups[folder]??=[]).push({kind:changes[i],file});
}
const history=git('log','--format=%s',start+'..'+end,'--').trim().split('\n').filter(Boolean);
console.log(JSON.stringify({groups,history},null,2));
