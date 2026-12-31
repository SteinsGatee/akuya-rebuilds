import { chromium } from 'playwright-core';
import { execFile } from 'node:child_process';
import { realpath,mkdtemp,rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export async function walkthrough(sources,destination) {
  const work = await mkdtemp(join(tmpdir(),'stitch-tour-'));
  const browser = await chromium.launch({channel:'chrome'});
  try {
    for(const [index,source] of sources.entries()) {
      const url=pathToFileURL(await realpath(source)).href;
      const page=await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844},deviceScaleFactor:2});
      await page.route('**/*',route=>route.request().url()===url?route.continue():route.abort());
      await page.goto(url);
      await page.screenshot({path:join(work,'page'+index+'.png')});
      await page.close();
    }
    const animation="zoompan=z='1+0.0008*mod(on,60)':x='iw/2-iw/zoom/2':y='0':d=60:s=780x1688:fps=30,"+
      "fade=in:0:6,fade=out:"+ (60*sources.length-6) +":6,format=yuv420p";
    await promisify(execFile)('ffmpeg',['-nostdin','-v','error','-n','-framerate','1','-i',join(work,'page%d.png'),
      '-vf',animation,'-c:v','libx264','-preset','veryfast','-crf','19','-an','-movflags','+faststart',destination]);
  } finally {await browser.close();await rm(work,{recursive:true,force:true});}
}

if(import.meta.main) {
  const [output,...sources]=process.argv.slice(2);
  if (!output||!sources.length) throw Error('用法  node video.mjs <新 MP4> <HTML 文件...>');
  await walkthrough(sources,output);
  console.log(output);
}
