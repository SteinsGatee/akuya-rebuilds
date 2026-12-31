import { createFlightView } from './flight-view.js'
import { boards, story } from './workshop.js'
import { createGameplay } from './gameplay.js'
import { validate, modes, themes } from './design.js'

// The same offline document is used by the sandboxed preview and every export.
export function playable(spec, engine) {
  const settings = validate(spec)
  const palette = { ...themes[settings.theme] }
  if (settings.accent) palette.accent = settings.accent
  const layout =
    settings.mode === 'story' ? settings.dialogue || story : settings.board || boards[settings.mode] || null
  const aerial = settings.mode === 'channel'
  const flight = aerial ? createFlightView.toString() : 'null'
  const data = JSON.stringify([settings, modes[settings.mode], palette, layout]).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<link rel="icon" href="data:,"><title>小游坊</title>
<style>
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#101322;display:grid;place-items:center;min-height:100svh;color:white;font-family:system-ui,"PingFang SC",sans-serif;overscroll-behavior:none}
main{position:relative;overflow:hidden;container-type:inline-size;width:min(100vw,65.625svh);aspect-ratio:420/640;user-select:none;-webkit-user-select:none;background:var(--sky)}
canvas{display:block;width:100%;height:100%;touch-action:none}
button{font:inherit;cursor:pointer;color:white;font-weight:700;background:#080e2875;border:1px solid #ffffff40;border-radius:3cqw;min-height:10cqw;min-width:10cqw;font-size:3.4cqw;touch-action:manipulation}
button:focus-visible{outline:3px solid white;outline-offset:2px}
canvas:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
button:active{transform:translateY(2px)}
header,footer{position:absolute;left:4.4%;right:4.4%;display:flex;align-items:center;justify-content:space-between;gap:2cqw}
header{top:3%;font-size:4cqw;pointer-events:none}
header button{pointer-events:auto}
#score{color:#ffe88f}
#hearts{color:#ffb1ae;letter-spacing:.08em;font-size:3.55cqw}
#time{margin-left:auto;font-variant-numeric:tabular-nums}
#title{position:absolute;top:9%;left:3%;right:3%;text-align:center;pointer-events:none}
#title small{letter-spacing:.25em;opacity:.9;color:var(--accent);font-size:3.4cqw}
h1{margin:1.5cqw 0;font-size:9cqw;letter-spacing:.02em;text-shadow:0 .7cqw 0 #1713296b;overflow-wrap:anywhere}
#start{position:absolute;left:8%;right:8%;bottom:7%;text-align:center}
#prompt{font-size:3.8cqw;line-height:1.6;margin:0 auto 4cqw;max-width:80cqw;font-weight:550;text-shadow:0 1px 4px #081139}
#play{width:75%;background:var(--accent);color:var(--ink);box-shadow:0 1.2cqw 0 #0f14275e;padding:3.7cqw;border:0;border-radius:6cqw;font-size:4.6cqw;letter-spacing:.075em}
footer{bottom:3%;font-size:3.2cqw;color:#fffde8}
#how{flex:1;line-height:1.4}
#moves{display:flex;position:absolute;bottom:9.5%;left:15%;right:15%;gap:2cqw;justify-content:center}
#moves button{width:14cqw;height:12cqw;font-size:6cqw}
#stage[data-state=paused] canvas,#stage[data-state=lost] canvas{opacity:.52}
#stage[data-state=ready] #title{top:9%}
#cta{display:block;color:var(--accent);text-align:center;margin-top:3cqw;font-weight:700;font-size:3.9cqw}
body.wide{background:linear-gradient(125deg,${palette.sky},${palette.sea});min-height:100svh}
body.wide main{box-shadow:0 0 100px #10132266}
@media(min-aspect-ratio:4/3){
 body.wide main{width:min(57svh,42vw);overflow:visible}
 body.wide #title,body.wide header{left:-91%;right:106%;top:24%;flex-wrap:wrap}
 body.wide #start,body.wide footer{left:106%;right:-91%;top:37%;bottom:auto;flex-wrap:wrap;justify-content:center}
 body.wide #prompt{font-size:4.1cqw}
 body.wide #how{flex-basis:100%;text-align:center;margin-bottom:4cqw}
}
#stage[data-renderer=webgl2] #title{text-shadow:0 .5cqw 2cqw #101326bc}
#stage[data-renderer=webgl2] #prompt{background:#0c183cac;border-radius:4cqw;padding:2cqw 3cqw;font-size:3.45cqw}
#stage[data-renderer=webgl2] header,#stage[data-renderer=webgl2] footer{text-shadow:0 .4cqw 1cqw #111734ee}
</style></head>
<body><main id="stage" data-state="ready">
<canvas tabindex="0" width="840" height="1280" aria-label="游戏画面"></canvas>
<header hidden><b id="score" aria-live="polite"></b><b id="hearts"></b><b id="time"></b><button id="pause">暂停</button></header>
<section id="title"><small id="stamp"></small><h1></h1></section>
<section id="start"><p id="prompt"></p><button id="play">开始游戏</button><a id="cta" hidden target="_blank" rel="noopener noreferrer"></a></section>
<div id="moves" hidden><button data-step="3" aria-label="向左">←</button><button data-step="0" aria-label="向上">↑</button><button data-step="2" aria-label="向下">↓</button><button data-step="1" aria-label="向右">→</button></div>
<footer hidden><span id="how"></span><button id="hint" hidden>提示</button><button id="reset">重玩</button></footer>
</main>
<script>
${engine.replace('export function launch', 'function launch')}
launch(...${data}, (${createGameplay.toString()}),false,(${flight}))
</script></body></html>`
}
