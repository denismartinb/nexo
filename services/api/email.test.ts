import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OAuth2Client } from 'google-auth-library'
import { GmailEmail, gmailSenderSecret, ProjectEmail } from './email.ts'

const email = { to: 'test@example.org', subject: 'Confirmación', body: 'Texto aprobado.' }

test('sin secreto configurado el correo es simulado', async () => {
  assert.equal(await new ProjectEmail().send(email), 'dry-run')
})

test('sin versión del secreto no conecta Gmail y no confunde un 403 con simulación', async () => {
  const path = 'projects/mov-dev19/secrets/nexo-email-sender'
  const missing = gmailSenderSecret({ request: async () => { throw { response: { status: 404 } } } })
  assert.equal(await new ProjectEmail(path, missing, () => assert.fail()).send(email), 'dry-run')
  const denied = gmailSenderSecret({ request: async () => { throw { response: { status: 403 } } } })
  await assert.rejects(new ProjectEmail(path, denied, () => assert.fail()).send(email))
})

test('lee el secreto OAuth en el momento del envío y solo entonces llama a Gmail', async () => {
  const path = 'projects/mov-dev19/secrets/nexo-email-sender'
  const credentials = { type: 'oauth', client_id: 'id-de-prueba', client_secret: 'valor-simulado', refresh_token: 'token-simulado' }
  const read = gmailSenderSecret({ async request(options): Promise<never> {
    assert.equal(options.url, 'https://secretmanager.googleapis.com/v1/' + path + '/versions/latest:access')
    return { data: { payload: { data: Buffer.from(JSON.stringify(credentials)).toString('base64') } } } as never
  } })
  let sends = 0
  const provider = new ProjectEmail(path, read, sender => {
    assert.deepEqual(sender, credentials)
    return { async request(options): Promise<never> {
      sends++
      assert.equal(options.url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
      assert.equal(options.retry, false)
      return {} as never
    } }
  })
  assert.equal(sends, 0)
  assert.equal(await provider.send(email), 'sent')
  assert.equal(sends, 1)
})

test('Gmail recibe un mensaje MIME al destinatario aprobado y rechaza encabezados inyectados', async () => {
  const calls: unknown[] = []
  const client = { async request(options: unknown): Promise<never> { calls.push(options); return {} as never } } satisfies Pick<OAuth2Client, 'request'>
  const provider = new GmailEmail(client)
  assert.equal(await provider.send(email), 'sent')
  await assert.rejects(provider.send({ ...email, to: 'test@example.org\r\nBcc:other@example.org' }))
  assert.equal(calls.length, 1)
  const [{ url, data }] = calls as { url: string; data: { raw: string } }[]
  assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
  const mime = Buffer.from(data.raw, 'base64url').toString('utf8')
  assert.match(mime, /^To: test@example\.org\r\nSubject: =\?UTF-8\?B\?/)
  assert.equal(Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString('utf8'), email.body)
})
