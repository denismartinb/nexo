import assert from 'node:assert/strict'
import { test } from './test-fixture.ts'
import { Canvases, htmlDigest, previewHeaders, previewHtml } from './canvas.ts'
import type { Mission } from './mission.ts'
import type { Store } from './store.ts'

function fixture() {
  let mission = {} as Mission
  let now = 0
  const store: Store = {
    async read() { return structuredClone(mission) },
    async list() { return [] },
    async active() { return [] },
    async due() { return [] },
    async change(_id, update) {
      const result = update(structuredClone(mission))
      if (result.mission) mission = result.mission
      return result.value
    },
  }
  return { canvases: new Canvases(store, () => now), advance: () => { now += 86_400_000 } }
}

test('versiones inmutables, aprobación de destino privado y vuelta a una versión anterior', async () => {
  const { canvases } = fixture()
  const source = (title: string) => ({ title, sections: [{ title: 'Resultado', body: 'Ejemplo' }] })
  await canvases.save('m', source('Primera'), 'Gemini')
  await canvases.save('m', source('Segunda'), 'Gemini')
  const { revisions, approvals } = await canvases.request('m', 2)
  assert.notEqual(revisions[0].digest, revisions[1].digest)
  assert.equal(approvals[0].destination, 'private')
  assert.equal(approvals[0].digest, revisions[1].digest)
  assert.equal((await canvases.read('m')).active, undefined)
  assert.equal((await canvases.resolve('m', approvals[0].id, 'approve')).active, 2)
  assert.equal((await canvases.read('m')).approvals[0].resolvedAt, 0)
  assert.equal((await canvases.read('m')).approvals[0].approvedBy, 'test-user')
  await assert.rejects(canvases.resolve('m', approvals[0].id, 'approve'), { status: 409 })
  const rollback = (await canvases.request('m', 1)).approvals.at(-1)!
  const rolled = await canvases.resolve('m', rollback.id, 'approve')
  assert.equal(rolled.active, 1)
  assert.deepEqual(rolled.revisions, revisions)
})

test('el rechazo o la caducidad no cambian el activo y la vista no interpreta el texto como HTML', async () => {
  const { canvases, advance } = fixture()
  const draft = { title: '<script>alert(1)</script>', sections: [{ title: 'A & B', body: '<img src="https://example.com/x">' }] }
  await canvases.save('m', draft, 'Gemini')
  const first = (await canvases.request('m', 1)).approvals[0]
  assert.equal((await canvases.resolve('m', first.id, 'reject')).active, undefined)
  const second = (await canvases.request('m', 1)).approvals[1]
  advance()
  await assert.rejects(canvases.resolve('m', second.id, 'approve'), { status: 409 })
  assert.match(previewHeaders['Content-Security-Policy'], /default-src 'none'/)
  assert.match(previewHtml(draft), /&lt;script&gt;/)
  assert.doesNotMatch(previewHtml(draft), /<script|<img/)
})

test('una revisión verificada conserva la huella del HTML que recibió el operador', async () => {
  const { canvases } = fixture()
  const content = { title: 'Guía', sections: [{ title: 'Paso', body: 'Comprueba los resultados.' }] }
  const { revisions: [revision] } = await canvases.save('m', content, 'Gemini', 42)
  assert.equal(revision.checkedAt, 42)
  assert.equal(revision.htmlDigest, htmlDigest(previewHtml(revision)))
})
