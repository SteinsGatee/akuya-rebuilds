import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {capture} from './skills/stitch-capture/scripts/capture.mjs';
import {build} from './skills/stitch-components/scripts/build.mjs';
import {walkthrough} from './skills/stitch-walkthrough/scripts/video.mjs';

async function output(t) {
  const root=await mkdtemp(join(tmpdir(),'stitch-pipeline-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}

test('snapshot keeps client-rendered content and drops active code, form values and external frames',async t=>{
  const root=await output(t);
  const source=join(root,'screen.html'),result=join(root,'snapshot.html');
  await writeFile(source,`<!doctype html><meta charset="utf-8"><style>h1{color:rgb(33,44,55)}</style>
    <input value="sample-private"><input type="password" value="example-password">
    <textarea>sample-message</textarea><button onclick="alert(1)">确定</button><iframe src="about:blank"></iframe>
    <canvas id="plot" width="20" height="10"></canvas><h1></h1>
    <script>document.querySelector('h1').textContent='脚本生成的车站';</script>`);
  const info=await capture(source,result);
  assert.deepEqual(info.warnings,[]);
  const html=await readFile(result,'utf8');
  assert.match(html,/脚本生成的车站/);
  assert.match(html,/rgb\(33, 44, 55\)/);
  assert.match(html,/data:image\/png/);
  assert.doesNotMatch(html,/onclick|<script|<iframe|sample-private|example-password|sample-message/);
  await assert.rejects(capture('https://example.com/',result),/本地/);
});

test('React web SSR, real action routing and portable native components use the generated tree',async t=>{
  const folder=join(await output(t),'ui');
  const screens=await build(['examples/first.html','examples/second.html'],folder);
  assert.equal(screens.length,2);
  const {createWeb,createNative}=await import(pathToFileURL(join(folder,'components.mjs')).href);
  const Web=createWeb(React);
  const text=renderToStaticMarkup(React.createElement(Web,{page:1}));
  assert.match(text,/东门站/);
  assert.match(text,/开启提醒/);
  assert.doesNotMatch(text,/<script/);
  const actions=[];
  function find(node,type) {
    if(node?.type===type) return node;
    return React.Children.toArray(node?.props?.children).map(n=>find(n,type)).find(Boolean);
  }
  const screen = Web({page:1,onAction:(...args)=>actions.push(args)});
  find(screen,'button').props.onClick({preventDefault(){}});
  const Native=createNative(React,{View:'box',Text:'note',Image:'image',Pressable:'tap',TextInput:'input',ScrollView:'scroll'});
  find(Native({onAction:(...args)=>actions.push(args)}),'tap').props.onPress();
  assert.deepEqual(actions,[[1,'action-1'],[0,'action-1']]);
  assert.equal(JSON.parse(await readFile(join(folder,'actions.json'),'utf8'))[0][0].label,'开启提醒');
});

test('offline walkthrough contains two 2s portrait shots with no audio stream',async t=>{
  const destination=join(await output(t),'tour.mp4');
  await walkthrough(['examples/first.html','examples/second.html'],destination);
  const {streams}=JSON.parse(execFileSync('ffprobe',['-loglevel','error','-show_entries','stream=codec_name,width,height,duration','-of','json',destination]));
  assert.equal(streams.length,1);
  assert.equal(streams[0].codec_name,'h264');
  assert.equal(Number(streams[0].duration),4);
  assert.equal(streams[0].width,780);
  assert.equal(streams[0].height,1688);
});
