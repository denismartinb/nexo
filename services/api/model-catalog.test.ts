import assert from 'node:assert/strict'
import test from 'node:test'
import type { GoogleAuth } from 'google-auth-library'
import { ModelCatalog, findVertexModel, probeVertexModel, type VertexModelConfig } from './model-catalog.ts'

test('el catálogo no oferta los modelos históricos, pero sigue resolviendo misiones guardadas', async () => {
  const catalog = new ModelCatalog({ project: 'test', claudeStatus: async () => ({}), async probe() { return { available: true } } })
  assert.deepEqual((await catalog.list()).models.map(({ id }) => id), ['claude', 'gemini-2.5-flash', 'gemini-2.5-pro', 'claude-opus-5-5'])
  await assert.rejects(catalog.resolve('gpt-oss'), { status: 400 })
  assert.equal(findVertexModel('gpt-oss')?.model, 'gpt-oss')
})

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

test('un mensaje Anthropic truncado por tokens de razonamiento sigue indicando que el modelo está disponible', async () => {
  const anthropic: VertexModelConfig = {
    id: 'claude-opus-5-5', label: 'Claude Opus 5.5', publisher: 'anthropic', location: 'global', model: 'claude-opus-5-5',
  }
  let requestData: unknown
  const auth = {
    getClient: async () => ({
      request: async ({ data }: { data: unknown }) => {
        requestData = data
        return { status: 200, data: {
          type: 'message', role: 'assistant', model: 'claude-opus-5-5',
          content: [{ type: 'thinking', thinking: 'reasoning consumed the output budget' }, { type: 'text', text: '' }],
          stop_reason: 'max_tokens',
        } }
      },
    }),
  } as unknown as GoogleAuth

  assert.deepEqual(await probeVertexModel('test', anthropic, auth), { available: true })
  assert.equal((requestData as { max_tokens?: number }).max_tokens, 256)
  assert.equal((requestData as { thinking?: unknown }).thinking, undefined)
})

test('el probe Anthropic usa host global para modelos Claude configurados en global', async () => {
  const auth = {
    getClient: async () => ({
      request: async ({ url }: { url: string }) => {
        assert.match(url, /^https:\/\/aiplatform\.googleapis\.com\/v1\/projects\/test\/locations\/global\//)
        return { status: 200, data: { type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: 'end_turn' } }
      },
    }),
  } as unknown as GoogleAuth
  assert.deepEqual(await probeVertexModel('test', {
    id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', publisher: 'anthropic', location: 'global', model: 'claude-haiku-5-5',
  }, auth), { available: true })
})
