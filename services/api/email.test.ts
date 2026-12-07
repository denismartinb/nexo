import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { OAuth2Client } from 'google-auth-library'
import { GmailEmail, ProjectEmail } from './email.ts'

const email = { to: 'test@example.org', subject: 'Confirmación', body: 'Texto aprobado.' }

test('sin secreto configurado el correo es simulado', async () => {
  assert.equal(await new ProjectEmail().send(email), 'dry-run')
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
