import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ClaudeWorker } from './claude.ts'
import { Owner, ownerEmail } from './owner.ts'

test('Claude requiere la aserción firmada de IAP y el titular exacto', async () => {
  const owner = new Owner('nexo-test', async (token, aud) => {
    assert.equal(aud, 'nexo-test')
    if (token === 'forged') throw Error('firma inválida')
    return { email: token === 'owner' ? ownerEmail : 'other@example.org', sub: '1234' }
  })
  await owner.require('owner')
  await assert.rejects(owner.require('other'), { status: 403 })
  await assert.rejects(owner.require('forged'), { status: 403 })
  await assert.rejects(owner.require(), { status: 403 })
  await assert.rejects(new Owner().require('owner'), { status: 403 })
})

test('el payload inválido se rechaza antes de contactar al worker y no se devuelve', async () => {
  const worker = new ClaudeWorker(undefined, undefined, true)
  await assert.rejects(worker.submit({ attempt: '4e2c878b-4ebe-4b2f-83a4-b27338f6cf1a', code: 'invalid sentinel!' }),
    { status: 400, message: 'Código no válido.' })
})
