import assert from 'node:assert/strict'
import test from 'node:test'
import { ModelCatalog, type VertexModelConfig } from './model-catalog.ts'

const candidates: VertexModelConfig[] = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', publisher: 'google', location: 'europe-west1', model: 'gemini-2.5-flash' },
  { id: 'gemini-2.5-pro', label: 'Pro', publisher: 'google', location: 'europe-west1', model: 'gemini-2.5-pro' },
]

test('el catálogo cachea probes, marca modelos sin texto como no disponibles y rechaza su selección', async () => {
  let probes = 0
  const catalog = new ModelCatalog({
    project: 'test', candidates, claudeStatus: async () => ({ state: 'disconnected', canSubmit: false }),
    async probe(candidate) { probes++; return candidate.id === 'gemini-2.5-flash' ? { available: true } : { available: false, reason: 'HTTP 404' } },
  })
  const result = await catalog.list()
  assert.equal(result.default, 'gemini-2.5-flash')
  assert.equal(result.models.find(model => model.id === 'gemini-2.5-flash')?.label, 'Gemini 2.5 Flash')
  assert.equal(result.models.find(model => model.id === 'gemini-2.5-flash')?.available, true)
  assert.equal(result.models.find(model => model.id === 'gemini-2.5-pro')?.reason, 'HTTP 404')
  await catalog.list()
  assert.equal(probes, 2)
  await assert.rejects(catalog.resolve('gemini-2.5-pro'), { status: 400 })
  await assert.rejects(catalog.resolve('unknown'), { status: 400 })
})

test('Claude conectado queda disponible y es el modelo predeterminado', async () => {
  const catalog = new ModelCatalog({
    project: 'test', candidates: [], claudeStatus: async () => ({ state: 'connected', canSubmit: true }),
    async probe() { return { available: false } },
  })
  const result = await catalog.list()
  assert.equal(result.default, 'claude')
  assert.equal(result.models.find(model => model.id === 'claude')?.label, 'Claude (tu cuenta)')
  assert.equal((await catalog.resolve('claude')).available, true)
})
