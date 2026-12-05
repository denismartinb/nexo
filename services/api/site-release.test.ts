import assert from 'node:assert/strict'
import { test } from 'node:test'
import { htmlDigest, previewHtml, type Canvas } from './canvas.ts'
import { Problem } from './mission.ts'
import { releaseSite } from './site-release.ts'

test('publicación desactivada, aprobación y SHA requeridos, rollback sin sobrescribir revisiones', async () => {
  const revisions: Canvas['revisions'] = [1, 2].map(version => {
    const content = { title: 'Página ' + version, sections: [{ title: 'Prueba', body: 'Texto.' }] }
    return { ...content, version, digest: 'digest-' + version, htmlDigest: htmlDigest(previewHtml(content)), author: 'Gemini', createdAt: 1, checkedAt: 2 }
  })
  const approvals: Canvas['approvals'] = [{ id: 'a', version: 1, digest: revisions[0].digest, destination: 'private', result: 'approve', expiresAt: 1000 }]
  const canvases = { async read() { return { revisions, approvals } } }
  const stored = new Map<string, { data: string; generation: string }>()
  let generation = 0
  const open = () => ({
    async put(name: string, data: string, _contentType: string, expected: string) {
      if ((stored.get(name)?.generation ?? '0') !== expected) throw new Problem(409, 'Conflicto')
      const id = String(++generation)
      stored.set(name, { data, generation: id })
      return id
    },
    async read(name: string) { return stored.get(name)!.data },
  })
  const input = (version: number, previousGeneration: string) => ({
    mission: 'a'.repeat(64), version, bucket: 'nexo-sites-test', sha256: revisions[version - 1].htmlDigest!, previousGeneration,
  })
  await assert.rejects(releaseSite(false, input(1, '0'), canvases, () => { throw Error('GCS no debe abrirse.') }), { status: 403 })
  await assert.rejects(releaseSite(true, input(2, '0'), canvases, open), { status: 409 })
  assert.equal(stored.size, 0)
  const first = await releaseSite(true, input(1, '0'), canvases, open)
  approvals.push({ ...approvals[0], id: 'b', version: 2, digest: revisions[1].digest })
  const second = await releaseSite(true, input(2, first.generation), canvases, open)
  await assert.rejects(releaseSite(true, input(1, first.generation), canvases, open), { status: 409 })
  const rolled = await releaseSite(true, input(1, second.generation), canvases, open)
  assert.equal(stored.size, 3)
  const active = JSON.parse(stored.get(rolled.uri.split('nexo-sites-test/')[1])!.data)
  assert.equal(active.version, 1)
  assert.equal(htmlDigest(stored.get(active.artifact)!.data), input(1, '0').sha256)
})
