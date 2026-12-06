import assert from 'node:assert/strict'
import { test } from 'node:test'
import { htmlDigest } from './canvas.ts'
import type { Mission } from './mission.ts'
import type { Store } from './store.ts'
import { PublicProjects, publicProjectTarget } from './public-project.ts'

const id = '1'.repeat(64)
const html = '<h1>Café de prueba</h1>'
const sha256 = htmlDigest(html)
const destination = { bucket: 'nexo-public-sites-pruebas', origin: 'https://cafeteria.example.org' }
const approval = { decision: 'PUBLICAR EN INTERNET', version: 1, destination, sha256 }

function fixture(material = html, fail = false) {
  let mission = { id, state: 'completed', events: [], projectRelease: { active: 1, generation: '1',
    revisions: [{ version: 1, sha256, digest: 'build', checks: [] }] } } as unknown as Mission
  const store: Pick<Store, 'read' | 'change'> = {
    async read() { return structuredClone(mission) },
    async change(_id, update) {
      const result = update(structuredClone(mission))
      if (result.mission) mission = result.mission
      return result.value
    },
  }
  const writes: unknown[][] = []
  const service = new PublicProjects(store, publicProjectTarget('true', destination.bucket, destination.origin), async () => material,
    bucket => ({ async put(...args) {
      assert.equal(mission.publicProject?.state, 'pending')
      assert.equal(mission.events.at(-1)?.type, 'project.publication_approved')
      writes.push([bucket, ...args])
      if (fail) throw Error()
      return String(writes.length)
    } }))
  return { service, store, writes }
}

test('la publicación desactivada no lee ni escribe y el destino debe ser independiente', async () => {
  const target = publicProjectTarget(undefined, destination.bucket, destination.origin)
  const disabled = new PublicProjects({ read: async () => assert.fail(), change: async () => assert.fail() },
    target, async () => assert.fail(), () => assert.fail())
  await assert.rejects(disabled.status(id), { status: 404 })
  await assert.rejects(disabled.approve(id, approval), { status: 404 })
  assert.throws(() => publicProjectTarget('true', 'nexo-artifacts-mov-dev19', destination.origin))
  assert.throws(() => publicProjectTarget('true', destination.bucket, 'https://nexo-api-jq5zm7qymq-ew.a.run.app'))
})

test('el titular debe aprobar la huella de la versión activa y el destino exacto antes de escribir', async () => {
  const { service, writes } = fixture()
  await assert.rejects(service.approve(id, { ...approval, decision: 'approve' }))
  await assert.rejects(service.approve(id, { ...approval, sha256: '2'.repeat(64) }), { status: 409 })
  await assert.rejects(service.approve(id, { ...approval, destination: { ...destination, origin: 'https://otro.example.org' } }), { status: 409 })
  await assert.rejects(fixture('HTML modificado').service.approve(id, approval), { status: 409 })
  assert.equal(writes.length, 0)
  const result = await service.approve(id, approval)
  assert.equal(result.url, destination.origin + '/projects/' + id + '/index.html')
  assert.deepEqual(writes, [[destination.bucket, 'projects/' + id + '/index.html', html, 'text/html; charset=utf-8', '0']])
  assert.equal((await service.status(id)).publication?.state, 'published')
})

test('un resultado incierto no vuelve a publicar automáticamente', async () => {
  const { service, writes } = fixture(html, true)
  await assert.rejects(service.approve(id, approval), { status: 502 })
  assert.equal((await service.status(id)).publication?.state, 'uncertain')
  await assert.rejects(service.approve(id, approval), { status: 409 })
  assert.equal(writes.length, 1)
})
