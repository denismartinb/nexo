import assert from 'node:assert/strict'
import test from 'node:test'
import type { Request, Response } from 'express'
import { modelCatalogRoute } from './models-route.ts'

test('GET /v1/models comprueba al titular antes de consultar el catálogo', async () => {
  let authorized = false
  let ownerChecks = 0
  let catalogReads = 0
  const payload = { default: 'scripted', models: [] }
  const route = modelCatalogRoute({
    async list() { catalogReads++; return payload },
  }, async () => {
    ownerChecks++
    if (!authorized) throw Object.assign(new Error('denegado'), { status: 403 })
  })
  const errors: unknown[] = []
  const responses: unknown[] = []
  const request = {} as Request
  const response = { json(value: unknown) { responses.push(value); return this } } as unknown as Response
  const next = (error?: unknown) => { if (error) errors.push(error) }

  await route(request, response, next)
  assert.equal(ownerChecks, 1)
  assert.equal(catalogReads, 0)
  assert.equal((errors[0] as { status?: number }).status, 403)
  assert.deepEqual(responses, [])

  authorized = true
  await route(request, response, next)
  assert.equal(ownerChecks, 2)
  assert.equal(catalogReads, 1)
  assert.deepEqual(responses, [payload])
})
