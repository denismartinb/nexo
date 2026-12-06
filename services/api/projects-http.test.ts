import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { test } from 'node:test'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { Problem } from './mission.ts'
import { Owner } from './owner.ts'

test('el host F3 autentica proyectos, publicación y lectura de enlaces detrás de IAP', async t => {
  const origin = 'https://agente.example'
  const config = loadConfig({ NEXO_ENTRYPOINT: 'web', NEXO_ENGINE: 'runner', NEXO_STORE: 'memory',
    NEXO_MODEL: 'scripted', NEXO_AUTH_MODE: 'iap', NEXO_OWNER_IAP_AUDIENCE: 'audience',
    NEXO_ALLOWED_EMAILS: 'owner@example.com', NEXO_COLLECTION_PREFIX: 'agente_',
    NEXO_APP_ORIGIN: origin, NEXO_PREVIEW_ORIGIN: 'https://preview.example',
    NEXO_PREVIEW_SIGNING_KEY: 'x'.repeat(32), NEXO_PROJECT_BUILDS_BUCKET: 'builds-test',
    NEXO_RUNNER_ARTIFACT_BUCKET: 'uploads-test' })
  t.mock.method(Owner.prototype, 'require', async (assertion?: string) => {
    if (assertion !== 'verified') throw new Problem(403, 'Se requiere identidad verificada.')
    return { uid: 'owner', email: 'owner@example.com' }
  })
  const app = createApp(config, undefined, undefined, ({ authenticate }) => ({ async handler(request) {
    const { pathname } = new URL(request.url)
    const user = await authenticate(request)
    if (pathname === '/v1/shared/artifacts') {
      assert.equal(user, undefined)
      return request.headers.get('authorization') === 'Bearer share-test'
        ? Response.json({ title: 'Entregable compartido', exports: [] }) : new Response(null, { status: 404 })
    }
    assert.equal(user?.uid, 'owner')
    if (request.method === 'POST') {
      assert.equal(request.headers.get('origin'), origin)
      assert.deepEqual(await request.json(), { approvalId: 'approval', version: 1, digest: 'digest' })
      return new Response(null, { status: 204 })
    }
    if (pathname.endsWith('/source.zip')) return new Response('ZIP', { headers: { 'Content-Type': 'application/zip' } })
    return Response.json({ user: user.uid })
  } }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const send = (path: string, headers = {}, method = 'GET', body?: string) =>
    new Promise<Response>((resolve, reject) => {
      const outgoing = request(base + path, { method, headers: { host: 'agente.example', ...headers } }, incoming => {
        const chunks: Buffer[] = []
        incoming.on('data', chunk => chunks.push(chunk))
        incoming.once('error', reject)
        incoming.once('end', () => resolve(new Response(incoming.statusCode === 204 ? null : Buffer.concat(chunks),
          { status: incoming.statusCode, headers: incoming.headers as Record<string, string> })))
      })
      outgoing.once('error', reject)
      outgoing.end(body)
    })
  const owner = { 'X-Goog-IAP-JWT-Assertion': 'verified' }
  assert.equal((await send('/v1/projects', { 'X-Nexo-User': 'owner' })).status, 403)
  assert.deepEqual(await (await send('/v1/projects', owner)).json(), { user: 'owner' })
  const zip = await send('/v1/projects/p/versions/1/source.zip', owner)
  assert.equal(zip.headers.get('content-type'), 'application/zip')
  assert.equal(await zip.text(), 'ZIP')
  for (const action of ['approve', 'publish', 'rollback', 'unpublish']) {
    const response = await send('/v1/projects/p/' + action, { ...owner, origin, 'content-type': 'application/json' },
      'POST', JSON.stringify({ approvalId: 'approval', version: 1, digest: 'digest' }))
    assert.equal(response.status, 204)
  }
  assert.equal((await send('/v1/shared/artifacts', { authorization: 'Bearer share-test' })).status, 403)
  assert.equal((await send('/entregables/compartidos')).status, 403)
  assert.deepEqual(await (await send('/v1/shared/artifacts', { ...owner, authorization: 'Bearer share-test' })).json(),
    { title: 'Entregable compartido', exports: [] })
  assert.equal((await send('/v1/shared/artifacts', {}, 'POST')).status, 403)
  assert.equal((await send('/v1/missions')).status, 403)
})
