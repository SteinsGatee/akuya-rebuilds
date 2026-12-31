import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import snapshot from './src/snapshot.json' with {type:'json'}
import {render} from './render.mjs'

export default {
  plugins:[{
    name:'pitboard-static',
    async configureServer(server) {
      const folder=join(server.config.cacheDir,'pitboard')
      await render(snapshot,folder,process.env.PITBOARD_URL||'http://127.0.0.1:'+server.config.server.port+'/')
      server.middlewares.use(async(req,res,next)=>{
        const path=req.url.split('?')[0]
        if(!/^\/(?:sitemap\.xml|readable\/index\.html|news\/(?:index\.html|feed\.xml|\d{4}-\d\d-\d\d\.html))$/.test(path)) return next()
        try {
          const bytes=await readFile(join(folder,path.slice(1)))
          res.setHeader('Content-Type',(path.endsWith('.xml')?'application/xml':'text/html')+'; charset=utf-8')
          res.end(bytes)
        } catch {res.statusCode=404;res.end('未找到对应的记录')}
      })
    }
  }]
}
