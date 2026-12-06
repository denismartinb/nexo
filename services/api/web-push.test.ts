import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { test } from 'node:test'
import { createWebPush, pushEndpoint } from './web-push.ts'

test('Web Push firma VAPID para el origen autorizado y no envía datos de la misión', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const push = createWebPush(JSON.stringify(privateKey.export({ format: 'jwk' })), 'mailto:nexo@example.org')!
  assert.equal(Buffer.from(push.publicKey, 'base64url').length, 65)
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(url, 'https://fcm.googleapis.com/fcm/send/test')
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.body, undefined)
    const token = new Headers(init?.headers).get('Authorization')?.match(/^vapid t=(.+),k=(.+)$/)
    assert.ok(token)
    assert.equal(token[2], push.publicKey)
    const [header, claims, signature] = token[1].split('.')
    assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud, 'https://fcm.googleapis.com')
    assert.ok(verify('sha256', Buffer.from(header + '.' + claims), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')))
    return new Response(null, { status: 410 })
  })
  assert.equal(await push.send('https://fcm.googleapis.com/fcm/send/test'), 'expired')
  assert.equal(pushEndpoint.safeParse('https://fcm.googleapis.com/api').success, false)
  assert.equal(pushEndpoint.safeParse('https://fcm.googleapis.com.invalid/fcm/send/test').success, false)
})
