import assert from 'node:assert/strict'
import test from 'node:test'
import { htmlDigest } from './canvas.ts'
import { Problem } from './mission.ts'
import { releaseProject } from './project-release.ts'

test('el proyecto privado exige aprobación y revalida la versión escrita antes de activar o volver atrás', async () => {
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
  const input = (version: number, previousGeneration: string) => {
    const html = '<html>Proyecto ' + version + '</html>'
    return { mission: 'a'.repeat(64), version, bucket: 'nexo-sites-test', html, sha256: htmlDigest(html), previousGeneration, approved: true }
  }
  const ok = async () => ({ ok: true })
  await assert.rejects(releaseProject(false, input(1, '0'), open, ok), { status: 403 })
  await assert.rejects(releaseProject(true, { ...input(1, '0'), approved: false }, open, ok))
  await assert.rejects(releaseProject(true, { ...input(1, '0'), sha256: '0'.repeat(64) }, open, ok), { status: 409 })
  assert.equal(stored.size, 0)
  const first = await releaseProject(true, input(1, '0'), open, ok)
  const manifest = first.uri.split('nexo-sites-test/')[1]
  const firstActive = stored.get(manifest)
  let calls = 0
  await assert.rejects(releaseProject(true, input(2, first.generation), open, async html => {
    assert.equal(html, input(2, '0').html)
    return { ok: ++calls === 1 }
  }), { status: 422 })
  assert.equal(calls, 2)
  assert.equal(stored.get(manifest), firstActive)
  const second = await releaseProject(true, input(2, first.generation), open, ok)
  await assert.rejects(releaseProject(true, input(1, first.generation), open, ok), { status: 409 })
  await releaseProject(true, input(1, second.generation), open, ok)
  const active = JSON.parse(stored.get(manifest)!.data)
  assert.equal(active.version, 1)
  assert.equal(stored.get(active.artifact)!.data, input(1, '0').html)
  assert.equal(stored.size, 3)
})
