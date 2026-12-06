import assert from 'node:assert/strict'
import { test } from 'node:test'
import { htmlDigest } from './canvas.ts'
import type { Mission } from './mission.ts'
import { PublicProjects, publicProjectTarget, verifyPublicRelease, type PublicationStore } from './public-project.ts'

const id = '1'.repeat(64)
const other = '2'.repeat(64)
const html = '<h1>Café de prueba</h1>'
const sha256 = htmlDigest(html)
const destination = { site: 'nexo-sites-pruebas', origin: 'https://nexo-sites-pruebas.web.app' }

function fixture(material = html, fail = false, badRetest = false) {
  const missions = new Map([id, other].map(key => [key, { id: key, goal: 'Proyecto ' + key[0], state: 'completed', events: [], projectRelease: {
    active: 1, generation: '1', revisions: [{ version: 1, sha256, digest: 'build', checks: [] }],
  } } as unknown as Mission]))
  let state: Awaited<ReturnType<PublicationStore['read']>> = { current: null, previous: null, card: null }
  let now = 0
  const store: PublicationStore = {
    async read() { return structuredClone(state) },
    async change(_site, mission, update) {
      const result = update(structuredClone(state), structuredClone(missions.get(mission)))
      if (result.state) state = result.state
      return result.value
    },
  }
  const writes: unknown[][] = []
  const retests: unknown[] = []
  const service = new PublicProjects(store, publicProjectTarget('true', destination.site), async () => material, site => ({
    async publish(source) {
      assert.equal(state.card?.state, 'approved')
      writes.push([site, source])
      if (fail) throw Error()
      return String(writes.length)
    },
    async rollback(version) { assert.equal(state.card?.state, 'approved'); writes.push([site, 'rollback', version]) },
    async withdraw() { assert.equal(state.card?.state, 'approved'); writes.push([site, 'withdraw']) },
  }), async (target, revision) => {
    retests.push([target.origin, revision?.version ?? null, revision?.sha256 ?? null])
    if (badRetest) throw Error()
  }, () => now)
  const request = (action: 'publish' | 'withdraw' | 'restore' = 'publish', project = id) => service.request(project, { action })
  const approve = (card: Awaited<ReturnType<typeof request>>) => service.decide(card.mission, { id: card.id, choice: 'approve' })
  return { service, missions, writes, retests, request, approve, expire: () => { now += 86_400_000 } }
}

test('la publicación desactivada no lee ni escribe y el destino debe ser independiente', async () => {
  const target = publicProjectTarget(undefined, destination.site)
  const disabled = new PublicProjects({ read: async () => assert.fail(), change: async () => assert.fail() },
    target, async () => assert.fail(), () => assert.fail(), async () => assert.fail())
  assert.equal(await disabled.attention(), null)
  await assert.rejects(disabled.status(undefined), { status: 404 })
  await assert.rejects(disabled.request(id, { action: 'publish' }), { status: 404 })
  await assert.rejects(disabled.decide(id, {}), { status: 404 })
  assert.throws(() => publicProjectTarget('true', 'nexo-artifacts-mov-dev19'))
  await assert.rejects(fixture().service.status(undefined), { status: 404 })
})

test('el POST directo no publica: la tarjeta fija la revisión y el destino, y la aprobación se consume una sola vez', async () => {
  const { service, writes, retests, request, approve, missions } = fixture()
  await assert.rejects(service.request(id, { decision: 'PUBLICAR EN INTERNET', version: 1, destination, sha256 }))
  await assert.rejects(service.decide(id, { id: crypto.randomUUID(), choice: 'approve' }), { status: 409 })
  const card = await request()
  assert.deepEqual(await service.attention(), card)
  assert.deepEqual([card.revision.version, card.revision.sha256, card.destination], [1, sha256, destination])
  await assert.rejects(service.decide(other, { id: card.id, choice: 'approve' }), { status: 409 })
  assert.deepEqual(writes, [])
  const outcomes = await Promise.allSettled([approve(card), approve(card)])
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1)
  await assert.rejects(approve(card), { status: 409 })
  assert.equal(await service.attention(), null)
  assert.deepEqual(writes, [[destination.site, html]])
  assert.deepEqual(retests, [[destination.origin, 1, sha256]])
  assert.equal((await service.status(missions.get(id))).current?.verified, true)
})

test('un cambio de huella o de versión, HTML distinto, caducidad o rechazo no permite publicar', async () => {
  const { service, missions, writes, request, approve, expire } = fixture()
  const card = await request()
  const release = missions.get(id)!.projectRelease!
  release.revisions[0].sha256 = 'a'.repeat(64)
  await assert.rejects(approve(card), { status: 409 })
  release.revisions[0].sha256 = sha256
  release.revisions.push({ ...release.revisions[0], version: 2 })
  release.active = 2
  await assert.rejects(approve(card), { status: 409 })
  await service.decide(id, { id: card.id, choice: 'reject' })
  await assert.rejects(approve(card), { status: 409 })
  const expired = await request()
  expire()
  assert.equal(await service.attention(), null)
  await assert.rejects(approve(expired), { status: 409 })
  const changed = fixture('HTML modificado')
  await assert.rejects(changed.approve(await changed.request()), { status: 409 })
  assert.deepEqual(changed.writes, [])
  assert.deepEqual(writes, [])
})

test('otro proyecto puede publicar con aviso de reemplazo; restaurar y retirar requieren sus propias aprobaciones', async () => {
  const { service, request, approve, writes, retests, missions } = fixture()
  const first = await request()
  await assert.rejects(request('publish', other), { status: 409 })
  await approve(first)
  await assert.rejects(request('restore'), { status: 409 })
  const second = await request('publish', other)
  assert.equal(second.replaces?.mission, id)
  await approve(second)
  await assert.rejects(request('withdraw'), { status: 409 })
  const restore = await request('restore', other)
  assert.equal(restore.revision.mission, id)
  assert.equal(restore.revision.sha256, sha256)
  assert.equal(writes.length, 2)
  await approve(restore)
  assert.equal((await service.status(missions.get(id))).current?.mission, id)
  const withdraw = await request('withdraw')
  assert.equal(writes.length, 3)
  await approve(withdraw)
  assert.deepEqual(writes, [[destination.site, html], [destination.site, html], [destination.site, 'rollback', '1'], [destination.site, 'withdraw']])
  assert.deepEqual(retests.at(-1), [destination.origin, null, null])
  assert.equal((await service.status(missions.get(id))).current, null)
  assert.equal(missions.get(id)?.projectRelease?.active, 1)
})

test('un resultado incierto no vuelve a publicar automáticamente y un re-test fallido no marca el release como verificado', async () => {
  const uncertain = fixture(html, true)
  const card = await uncertain.request()
  await assert.rejects(uncertain.approve(card), { status: 502 })
  assert.equal((await uncertain.service.status(uncertain.missions.get(id))).result, 'uncertain')
  await assert.rejects(uncertain.approve(card), { status: 409 })
  await assert.rejects(uncertain.request(), { status: 409 })
  assert.equal(uncertain.writes.length, 1)
  const failedRetest = fixture(html, false, true)
  assert.deepEqual(await failedRetest.approve(await failedRetest.request()), { result: 'unverified' })
  const status = await failedRetest.service.status(failedRetest.missions.get(id))
  assert.equal(status.current?.verified, false)
  assert.equal(status.canWithdraw, true)
})

test('el re-test consulta la URL pública sin redirecciones y solo entrega los bytes aprobados al navegador', async () => {
  const revision = { mission: id, goal: 'Café', version: 1, sha256, checks: [] }
  let calls = 0
  await verifyPublicRelease(destination, revision, async (source, checks) => {
    assert.equal(source, html)
    assert.equal(checks, revision.checks)
    return true
  }, async (url, options) => {
    assert.equal(new URL(String(url)).origin, destination.origin)
    assert.equal(options?.redirect, 'error')
    return new Response(++calls === 1 ? 'HTML de la versión anterior' : html)
  }, async () => {})
  assert.equal(calls, 2)
  await assert.rejects(verifyPublicRelease(destination, revision, async () => assert.fail(),
    async () => new Response('HTML distinto'), async () => {}), { status: 502 })
  await verifyPublicRelease(destination, null, async () => assert.fail(), async () => new Response(null, { status: 404 }))
})
