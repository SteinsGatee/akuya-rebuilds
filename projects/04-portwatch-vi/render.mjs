import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {changes,progress,ranking,repoNames,repository,source,stage} from './src/feed.mjs'
import snapshot from './src/snapshot.json' with {type:'json'}

const escape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]))
const style='body{max-width:880px;margin:32px auto;padding:0 20px;font:16px/1.75 system-ui;color:#162629;background:#faf8f1}a{color:#16655d}h1{line-height:1.2}article{border-top:1px solid #bbb;padding:10px 0}small{color:#516365}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:10px 6px;border-top:1px solid #ccc;overflow-wrap:anywhere}td:first-child{max-width:30vw}strong{color:#b6310d}'
function document(title,html,canonical) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>'+escape(title)+' · Pitboard</title><link rel="canonical" href="'+escape(canonical)+'">'+
    '<link rel="alternate" type="application/rss+xml" title="Pitboard" href="../news/feed.xml"><style>'+style+
    '</style></head><body><nav><a href="../index.html">Pitboard 交互榜</a>　<a href="../readable/index.html">完整榜单</a>　'+
    '<a href="../news/index.html">逐期记录</a>　<a href="../news/feed.xml">RSS</a></nav><h1>'+escape(title)+'</h1>'+
    html+'<footer><p><a href="'+source+'">社区记录方法</a></p><small>进展来自社区公开报告。评分不是官方完成率或发售预告。本页不提供游戏下载。</small></footer></body></html>'
}
function table(rows) {
  return '<table><thead><tr><th>项目</th><th>评分</th><th>阶段</th><th>帧率</th><th>仓库</th></tr></thead><tbody>'+
    ranking(rows).map(row=>'<tr><td>'+escape(row.name)+'</td><td>'+progress(row).toFixed(1)+'</td><td>'+stage(row)+
      '</td><td>'+(row.fps??'—')+'</td><td>'+repoNames[repository(row).state]+'</td></tr>').join('')+'</tbody></table>'
}

export async function render(feed,folder,base='http://127.0.0.1:4173/') {
  const root=new URL(base)
  if(!['http:','https:'].includes(root.protocol)||root.username||root.password||root.search||root.hash) throw Error('请提供普通 HTTP(S) 站点根地址')
  if(!root.pathname.endsWith('/')) root.pathname+='/'
  const absolute=path=>new URL(path,root).href
  const days=changes(feed.history).filter(r=>r.leader && r.score!=null).reverse()
  const urls=['index.html','readable/index.html','news/index.html']
  await mkdir(join(folder,'readable'),{recursive:true})
  await mkdir(join(folder,'news'),{recursive:true})
  const warning='<p>分数由六项连续阶段、基础工作、帧率与稳定性计算。缺失项不能推断为已经完成。仓库核对只说明接口的可访问性。</p>'
  const page = '<p>阶段数据截至 '+escape(feed.updated.slice(0,10))+'。仓库可访问性单独检查，历史评分仍保留。</p>'+warning+
    ['tracked','watchlist'].map(tier=>'<h2>'+(tier==='tracked'?'进度榜':'观察名单')+'</h2>'+table(feed.rows.filter(r=>r.tier===tier))).join('')
  await writeFile(join(folder,'readable/index.html'),document('GTA VI 移植观察',page,absolute('readable/index.html')))
  let index='',items=''
  for(const item of days) {
    if(!/^\d{4}-\d\d-\d\d$/.test(item.date)) throw Error('日期格式有误')
    const filename=item.date+'.html',path='news/'+filename
    const title=item.date+' · '+item.leader+' 居首，评分 '+item.score.toFixed(1)
    const description='主榜 '+item.active+' 项，'+item.playable+' 项报告连续通过操作阶段。前三均分 '+item.average.toFixed(1)+'。'+
      (item.delta==null?'这是当前可比序列的第一期。':'本期最高分较上期变化 '+item.delta.toFixed(1)+' 分，名录新增 '+item.added+' 项、移出 '+item.removed+' 项。')
    const top=Object.entries(item.values).sort((a,b)=>b[1]-a[1]).slice(0,3)
    const movers=item.movers.map(m=>'<li>'+escape(feed.rows.find(row=>row.id===m.id)?.name??m.id)+'　'+
      (m.delta>0?'+':'')+m.delta.toFixed(1)+'</li>').join('')
    const report='<p>'+escape(description)+'</p><h2>当期前三</h2><ol>'+top.map(([id,val])=>
      '<li>'+escape(feed.rows.find(row=>row.id===id)?.name??id)+'　'+val.toFixed(1)+'</li>').join('')+'</ol>'+(movers?'<h2>分数变化</h2><ul>'+movers+'</ul>':'')+warning
    await writeFile(join(folder,path),document(title,report,absolute(path)))
    urls.push(path)
    index+='<article><h2><a href="'+filename+'">'+escape(title)+'</a></h2><p>'+escape(description)+'</p></article>'
    const url=escape(absolute(path))
    items+='<item><title>'+escape(title)+'</title><link>'+url+'</link><guid>'+url+'</guid>'+
      '<description>'+escape(description)+'</description></item>\n'
  }
  await writeFile(join(folder,'news/index.html'),document('逐期记录',index,absolute('news/index.html')))
  await writeFile(join(folder,'news/feed.xml'),'<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel>'+
    '<title>Pitboard · 逐期进度</title><link>'+escape(absolute('news/index.html'))+'</link><description>基于社区公开记录的逐日评分</description><language>zh-cn</language>\n'+items+'</channel></rss>\n')
  await writeFile(join(folder,'sitemap.xml'),'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+
    urls.map(path=>'<url><loc>'+escape(absolute(path))+'</loc></url>').join('\n')+'\n</urlset>\n')
  return urls
}

if(import.meta.main) {
  const urls=await render(snapshot,'dist',process.env.PITBOARD_URL)
  console.log('已构建',urls.length,'个页面，以及 RSS 和站点地图')
}
