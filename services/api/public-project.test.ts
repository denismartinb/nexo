import assert from 'node:assert/strict'
import { test } from 'node:test'
import { htmlDigest } from './canvas.ts'
import type { Mission } from './mission.ts'
import type { Store } from './store.ts'
import { PublicProjects, publicProjectTarget } from './public-project.ts'

const id = '1'.repeat(64)
const html = '<h1>Café de prueba</h1>'
const sha256 = htmlDigest(html)
const destination = { site: 'nexo-sites-pruebas', origin: 'https://nexo-sites-pruebas.web.app' }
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
  const service = new PublicProjects(store, publicProjectTarget('true', destination.site, id), async () => material,
    site => ({ async publish(source) {
      assert.equal(mission.publicProject?.state, 'pending')
      assert.equal(mission.events.at(-1)?.type, 'project.publication_approved')
      writes.push([site, source])
      if (fail) throw Error()
      return String(writes.length)
    }, async rollback(version) {
      assert.equal(mission.publicProject?.state, 'pending')
      writes.push([site, 'rollback', version])
    } }))
  return { service, store, writes }
}

test('la publicación desactivada no lee ni escribe y el destino debe ser independiente', async () => {
  const target = publicProjectTarget(undefined, destination.site, id)
  const disabled = new PublicProjects({ read: async () => assert.fail(), change: async () => assert.fail() },
    target, async () => assert.fail(), () => assert.fail())
  await assert.rejects(disabled.status(id), { status: 404 })
  await assert.rejects(disabled.approve(id, approval), { status: 404 })
  assert.throws(() => publicProjectTarget('true', 'nexo-artifacts-mov-dev19', id))
  assert.throws(() => publicProjectTarget('true', destination.site, 'https://nexo-api-jq5zm7qymq-ew.a.run.app'))
  await assert.rejects(fixture().service.status('2'.repeat(64)), { status: 404 })
})

test('el titular debe aprobar la huella de la versión activa y el destino exacto antes de escribir', async () => {
  const { service, writes } = fixture()
  await assert.rejects(service.approve(id, { ...approval, decision: 'approve' }))
  await assert.rejects(service.approve(id, { ...approval, sha256: '2'.repeat(64) }), { status: 409 })
  await assert.rejects(service.approve(id, { ...approval, destination: { site: 'nexo-sites-otro', origin: 'https://nexo-sites-otro.web.app' } }), { status: 409 })
  await assert.rejects(fixture('HTML modificado').service.approve(id, approval), { status: 409 })
  assert.equal(writes.length, 0)
  const result = await service.approve(id, approval)
  assert.equal(result.url, destination.origin + '/')
  assert.deepEqual(writes, [[destination.site, html]])
  assert.equal((await service.status(id)).publication?.state, 'published')
})

test('el rollback exige aprobar la huella de una versión pública anterior y reutiliza esa versión de Hosting', async () => {
  const { service, store, writes } = fixture()
  const rollback = { ...approval, decision: 'RESTAURAR PUBLICACIÓN' }
  await assert.rejects(service.approve(id, rollback), { status: 409 })
  await service.approve(id, approval)
  await assert.rejects(service.approve(id, rollback), { status: 409 })
  await store.change(id, mission => {
    assert.ok(mission?.projectRelease)
    mission.projectRelease.revisions.push({ ...mission.projectRelease.revisions[0], version: 2 })
    mission.projectRelease.active = 2
    return { mission, value: undefined }
  })
  await service.approve(id, { ...approval, version: 2 })
  await assert.rejects(service.approve(id, { ...rollback, sha256: '2'.repeat(64) }), { status: 409 })
  await service.approve(id, rollback)
  assert.deepEqual(writes, [[destination.site, html], [destination.site, html], [destination.site, 'rollback', '1']])
  const mission = await store.read(id)
  assert.equal(mission?.projectRelease?.active, 2)
  assert.equal(mission?.publicProject?.version, 1)
  assert.equal(mission?.events.at(-1)?.type, 'project.publication_rollback')
})

test('un resultado incierto no vuelve a publicar automáticamente', async () => {
  const { service, writes } = fixture(html, true)
  await assert.rejects(service.approve(id, approval), { status: 502 })
  assert.equal((await service.status(id)).publication?.state, 'uncertain')
  await assert.rejects(service.approve(id, approval), { status: 409 })
  assert.equal(writes.length, 1)
})
