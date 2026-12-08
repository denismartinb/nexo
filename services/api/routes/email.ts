// P16 · Preferencia del email propio y baja con un clic.
import express, { type Express } from 'express'
import { z } from 'zod'
import { validSelfAddress } from '../email-self.ts'
import type { ApiContext } from '../services.ts'
import { currentUser, requireUserId } from '../user-context.ts'

const page = (title: string, body: string) => '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
  '<title>' + title + '</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:#f6f6f4;color:#1d1d1b}' +
  'main{max-width:480px;margin:auto;background:#fff;border-radius:14px;padding:24px}button{font:inherit;min-height:44px;padding:0 20px;border-radius:999px;border:0;background:#1d1d1b;color:#fff}' +
  'a{color:inherit}</style></head><body><main><h1 style="font-size:20px;margin:0 0 12px">' + title + '</h1>' + body + '</main></body></html>'

export function registerEmail(app: Express, { selfEmail, flags }: Pick<ApiContext, 'selfEmail' | 'flags'>) {
  if (!selfEmail) return
  app.get('/v1/me/email', async (_req, res) => {
    const uid = requireUserId()
    const address = currentUser()?.email
    const [prefs, transport, mode] = await Promise.all([selfEmail.prefs(uid), selfEmail.transport(uid), flags.mode('email.self', uid)])
    res.json({ mode, address: validSelfAddress(address) ? address : null, subscribed: !prefs.unsubscribedAt, transport: transport?.name ?? null })
  })
  app.put('/v1/me/email', express.json({ limit: '1kb' }), async (req, res) => {
    const { subscribed } = z.strictObject({ subscribed: z.boolean() }).parse(req.body)
    const prefs = await selfEmail.setSubscribed(requireUserId(), subscribed)
    res.json({ subscribed: !prefs.unsubscribedAt })
  })
  // El enlace del email abre esta página; solo el botón da de baja (un GET nunca cambia nada).
  app.get('/v1/email/baja', async (_req, res) => {
    const prefs = await selfEmail.prefs(requireUserId())
    res.type('html').send(prefs.unsubscribedAt
      ? page('Ya no recibes emails de Nexo', '<p>Puedes volver a activarlos en tu perfil.</p><p><a href="/perfil">Ir al perfil</a></p>')
      : page('¿Dejar de recibir emails de Nexo?', '<p>Nexo dejará de enviarte los emails que le pides en tus misiones y rutinas. El resultado seguirá en la conversación.</p>' +
        '<form method="post" action="/v1/email/baja"><button type="submit">Darme de baja</button></form>'))
  })
  app.post('/v1/email/baja', express.urlencoded({ extended: false, limit: '1kb' }), async (_req, res) => {
    await selfEmail.setSubscribed(requireUserId(), false)
    res.type('html').send(page('Hecho: ya no recibirás emails de Nexo', '<p>Puedes volver a activarlos cuando quieras en tu perfil.</p><p><a href="/perfil">Ir al perfil</a></p>'))
  })
}
