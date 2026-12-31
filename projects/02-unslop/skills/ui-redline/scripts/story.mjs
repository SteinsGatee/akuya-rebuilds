import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

// Compose only pixels captured from the current run. No remote assets or soundtrack.
export async function story(browser, shots, output) {
  const work = await mkdtemp(join(tmpdir(), 'redline-reel-'));
  const page = await browser.newPage({viewport:{width:960,height:960}});
  try {
    await page.setContent(`<!doctype html><meta charset=utf-8>
      <style>
        *{box-sizing:border-box}body{margin:0;padding:50px;background:#e6e8df;color:#213f34;font:22px system-ui,sans-serif}
        header,footer{display:flex;align-items:center;justify-content:space-between}
        header{font:600 20px monospace;letter-spacing:2px}
        h1{font:700 48px/1.15 system-ui,sans-serif;margin:30px 0 46px}
        section{display:grid;grid-template-columns:548px 280px;gap:32px;align-items:start}
        img{width:100%;border:1px solid #9fb4a8;display:block}
        h2{font:650 17px monospace;margin:0 0 12px}b{display:block;font-size:94px;line-height:1.1;margin:30px 0 6px}
        p{margin:0;font-size:19px;color:#456252}
        footer{margin-top:36px;border-top:1px solid #94b1a2;padding-top:18px;font-size:18px}
        progress{accent-color:#17654d;width:380px;height:10px}
      </style>
      <header><span>UI REDLINE　/　页面校样</span><span id="step"></span></header>
      <h1></h1>
      <section>
        <div><h2>DESKTOP　1366 × 900</h2><img><b></b><p>两种视口剩余的检查项</p></div>
        <div><h2>MOBILE　390 × 844</h2><img></div>
      </section>
      <footer><span id="subject"></span><progress></progress></footer>`);
    for (const [i, shot] of shots.entries()) {
      await page.evaluate(async ({ shot, i, total }) => {
        const step = String(i+1).padStart(2,'0');
        document.querySelector('#step').textContent = step + ' / ' + String(total).padStart(2,'0');
        document.querySelector('h1').textContent = shot.title;
        document.querySelector('b').textContent = shot.count;
        document.querySelector('#subject').textContent = shot.subject.slice(0,20);
        document.querySelector('progress').value = (i+1)/total;
        await Promise.all([...document.images].map((img,j)=>{
          img.src = 'data:image/png;base64,' + shot.images[j];
          return img.decode();
        }));
      }, {shot,i,total:shots.length});
      await page.screenshot({path:join(work,'frame'+i+'.png')});
    }
    await promisify(execFile)('ffmpeg',[
      '-nostdin','-hide_banner','-loglevel','error','-y','-framerate','1','-i',join(work,'frame%d.png'),
      '-vf','fps=24,format=yuv420p','-an','-c:v','libx264','-preset','fast','-crf','17','-movflags','+faststart',output
    ]);
  } finally {
    await page.close();
    await rm(work,{recursive:true,force:true});
  }
}
