import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { z } from 'zod'
import { MemoryStore } from './store.ts'
import { Engine } from './engine.ts'
import { ScriptedModel } from './scripted-model.ts'
import { Owner, ownerMiddleware } from './owner.ts'
import { asUser } from './user-context.ts'
import { registerMissions } from './routes/missions.ts'
import type { ApiContext } from './services.ts'

test('el endpoint de imagen exige identidad, misión propia y URL presente antes de cualquier acceso de red', async () => {
  const alice = { uid: 'alice', email: 'alice@example.org' }, bob = { uid: 'bob', email: 'bob@example.org' }
  const store = new MemoryStore(), engine = new Engine(store, new ScriptedModel())
  const mission = await asUser(alice, () => engine.create('media-test-idempotency', { goal: 'Revisar https://127.0.0.1/a.png' }))
  const app = express()
  app.use(ownerMiddleware(new Owner('test', async token => {
    const user = token === 'alice' ? alice : token === 'bob' ? bob : undefined
    if (!user) throw Error('Invalid assertion')
    return { sub: user.uid, email: user.email }
  }, [alice.email, bob.email]), { local: false }))
  registerMissions(app, { store, id: z.string() } as unknown as ApiContext)
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(error.status ?? 500).json({ error: error.message }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  const call = (url: string, user?: string) => fetch(origin + '/v1/missions/' + mission.id + '/media?url=' + encodeURIComponent(url), { headers: user ? { 'X-Goog-IAP-JWT-Assertion': user } : {} })
  try {
    assert.equal((await call('https://example.com/a.png')).status, 403)
    assert.equal((await call('https://127.0.0.1/a.png', 'bob')).status, 404)
    assert.equal((await call('https://example.com/not-in-mission.png', 'alice')).status, 404)
    assert.equal((await call('https://127.0.0.1/a.png', 'alice')).status, 422)
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})
