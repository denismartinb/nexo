import express from 'express'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { siteServer } from '../../projects/site-server.mjs'
import type { Config } from '../config.ts'

const input = z.object({ path: z.string().max(8192).regex(/^\/(?:sites|p)\//),
  method: z.enum(['GET', 'HEAD', 'POST']), contentType: z.string().max(200),
  clientIp: z.string().refine(value => !!isIP(value)), body: z.string().max(43692),
}).strict()

/** IAM de Cloud Run autentica al relay; no acepta UID ni una URL de destino del cliente. */
export function registerSites(app: express.Express, config: Config, create = siteServer) {
  if (config.env.NEXO_ENTRYPOINT !== 'callbacks' || !config.env.NEXO_SITES_ORIGIN) return
  const handle = create(config.env)
  app.post('/internal/sites/serve', express.json({ limit: '52kb' }), async (req, res, next) => {
    const data = input.parse(req.body)
    const body = Buffer.from(data.body, 'base64')
    if (body.length > 32768 || body.toString('base64') !== data.body ||
        (data.method !== 'POST' && body.length)) { res.sendStatus(400); return }
    const url = new URL(data.path, config.env.NEXO_SITES_ORIGIN)
    if (url.origin !== config.env.NEXO_SITES_ORIGIN) { res.sendStatus(400); return }
    const response = await handle(new Request(url, { method: data.method,
      headers: { 'Content-Type': data.contentType, 'X-Nexo-Edge-Client-IP': data.clientIp },
      ...(data.method === 'POST' ? { body } : {}) }))
    res.status(response.status).set(Object.fromEntries(response.headers))
    if (!response.body || data.method === 'HEAD') { res.end(); return }
    const stream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
    res.once('close', () => stream.destroy())
    stream.on('error', next).pipe(res)
  })
}
