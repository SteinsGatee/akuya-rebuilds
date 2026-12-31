import { defineConfig } from 'vite'
import { generate } from './agent.mjs'

// Local development only. Static builds support the offline editor and CLI imports.
export default defineConfig({
  plugins: [
    {
      name: 'arcade-designer',
      configureServer(server) {
        server.middlewares.use('/api-arcade-draft', async (req, res) => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          if (req.method === 'GET')
            return res.end(JSON.stringify({ available: Boolean(process.env.ARCADE_MODEL) }))
          if (
            req.method !== 'POST' ||
            req.headers.origin !== 'http://' + req.headers.host ||
            !req.headers['content-type']?.startsWith('application/json')
          ) {
            res.statusCode = 403
            return res.end('{}')
          }
          try {
            let body = ''
            req.setEncoding('utf8')
            for await (const data of req) {
              body += data
              if (body.length > 10000) throw new Error('请求过长')
            }
            const { spec, instruction } = JSON.parse(body)
            const next = await generate(spec, instruction)
            res.end(JSON.stringify({ spec: next }))
          } catch (error) {
            res.statusCode = 400
            res.end(JSON.stringify({ error: error.message }))
          }
        })
      },
    },
  ],
})
