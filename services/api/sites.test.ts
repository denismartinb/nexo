import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { z } from 'zod'
import { loadConfig } from './config.ts'
import { registerSites } from './routes/sites.ts'
import { siteServer } from '../projects/site-server.mjs'

test('el arranque real conserva captcha IAM sin API key y sirve su configuración sin evaluar tokens', async t => {
  const config = loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_LOCAL_OWNER: '1',
    NEXO_ENTRYPOINT: 'callbacks', NEXO_COLLECTION_PREFIX: 'agente_test_', NEXO_PROJECT_BUILDS_BUCKET: 'test-builds',
    NEXO_SITES_BUCKET: 'test-sites', NEXO_SITES_ORIGIN: 'https://sites.run.app',
    NEXO_SITES_CAPTCHA_AUTH: 'iam', NEXO_SITES_CAPTCHA_SITE_KEY: 'public-site-key' })
  let tokenRequests = 0
  const app = express()
  // La declaración pública del módulo JS omite sus dependencias opcionales de prueba.
  registerSites(app, config, env => Reflect.apply(siteServer, undefined, [env, {
    db: {}, projects: {},
    publications: { sitesOrigin: env.NEXO_SITES_ORIGIN, async site() { return { prefix: 'test-publication/' } } },
    getAccessToken: async () => { tokenRequests++; throw new Error('El GET no debe evaluar el captcha') },
  }]))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const response = await fetch(`http://127.0.0.1:${address.port}/internal/sites/serve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: '/sites/estudio/forms/config', method: 'GET', clientIp: '192.0.2.10', contentType: '', body: '' }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { provider: 'recaptcha-enterprise', siteKey: 'public-site-key', action: 'contact' })
  assert.equal(tokenRequests, 0)
  assert.throws(() => loadConfig({ NEXO_SITES_CAPTCHA_AUTH: 'invalid' }))
})

test('el transporte IAM de sitios limita ruta, método, cuerpo y alcance; no admite identidad ni destino arbitrarios', async t => {
  const app = express(), seen: Request[] = []
  const config = loadConfig({ NEXO_STORE: 'memory', NEXO_MODEL: 'scripted', NEXO_LOCAL_OWNER: '1',
    NEXO_ENTRYPOINT: 'callbacks', NEXO_SITES_ORIGIN: 'https://sites.run.app' })
  registerSites(app, config, () => async request => {
    seen.push(request)
    return new Response('publicado', { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=15' } })
  })
  app.use(((error, _req, res, _next) => res.status(error instanceof z.ZodError ? 400 : 500).end()) as express.ErrorRequestHandler)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const endpoint = `http://127.0.0.1:${address.port}/internal/sites/serve`
  const payload = { path: '/sites/estudio/', method: 'GET', clientIp: '192.0.2.10', contentType: '', body: '' }
  const post = (body: object) => fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const response = await post(payload)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'publicado')
  assert.equal(seen[0].url, 'https://sites.run.app/sites/estudio/')
  assert.equal(seen[0].headers.get('X-Nexo-Edge-Client-IP'), '192.0.2.10')
  for (const body of [{ ...payload, path: '//other.example/sites/estudio/' }, { ...payload, path: '/v1/missions' },
    { ...payload, uid: 'other-user' }, { ...payload, method: 'DELETE' }, { ...payload, clientIp: 'spoofed' },
    { ...payload, body: 'not base64' }, { ...payload, body: Buffer.from('get-body').toString('base64') }]) {
    const rejected = await post(body)
    assert.equal(rejected.status, 400)
    await rejected.body?.cancel()
  }
  assert.equal(seen.length, 1)
  const missing = await fetch(endpoint)
  assert.equal(missing.status, 404)
  await missing.body?.cancel()
})
