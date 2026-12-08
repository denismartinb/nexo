// P16 · Email al propio usuario (`email_self`), detrás de `email.self`.
//
// El destinatario lo fija el servidor: la dirección con la que el usuario se identificó al crear la misión (o la de la
// rutina). El modelo solo pone asunto y cuerpo. Sin OK, porque solo puede llegarle a él. Reglas:
//   - una entrega por ejecución (por lanzamiento de la misión) y un tope diario por usuario;
//   - exactamente una vez: se reserva antes de enviar; si el proceso cae tras enviar, el registro queda «pending» y no
//     se repite nunca (mejor uno perdido que dos);
//   - HTML con texto alternativo; todo el contenido va escapado, sin imágenes ni enlaces activos salvo los nuestros
//     (misión y baja): lo que venga de una web llega como texto;
//   - baja con un clic: el enlace abre una página con un solo botón (un GET nunca da de baja: los escáneres de enlaces
//     del correo lo abrirían). Va detrás de la misma sesión que la web (IAP), así que no lleva token. Reversible.
// Datos: el registro vive bajo la misión (se borra con ella, caduca a los 30 días); la preferencia de baja, bajo el
// usuario (`users/{uid}/settings/email`).
import { randomUUID } from 'node:crypto'
import { Problem } from './mission.ts'
import type { RunnerStore } from './runner-store.ts'
import type { F1Mission } from './runner-store.ts'

export const SELF_EMAIL_DAILY_LIMIT = 10
export const SELF_EMAIL_RETENTION_MS = 30 * 86_400_000
const ADDRESS = /^[^<>\s@,;"\\]{1,64}@[^<>\s@,;"\\]{1,255}$/

export type SelfEmailInput = { subject: string; body: string }
export type RenderedEmail = { subject: string; text: string; html: string }
export type SelfEmailRecord = {
  id: string; toolUseId: string; launchSeq: number; state: 'pending' | 'sent' | 'shadow' | 'failed'
  transport?: string; subject: string; createdAt: number; sentAt?: number; expireAt: number; providerId?: string
}
export type EmailPrefs = { unsubscribedAt?: number; updatedAt: number }

export const validSelfAddress = (value: unknown): value is string => typeof value === 'string' && value.length <= 320 && ADDRESS.test(value)

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
/** Negrita de Markdown sobre texto ya escapado. Nada más se interpreta: ni enlaces, ni imágenes, ni HTML. */
const inline = (value: string) => escape(value).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')

/** Cuerpo en Markdown sencillo → HTML seguro (títulos, listas, párrafos, negrita). */
export function bodyHtml(body: string) {
  const out: string[] = []
  let list: string[] = [], paragraph: string[] = []
  const flushParagraph = () => {
    if (paragraph.length) out.push('<p style="margin:0 0 12px">' + paragraph.map(inline).join('<br>') + '</p>')
    paragraph = []
  }
  const flushList = () => {
    if (list.length) out.push('<ul style="margin:0 0 12px;padding-left:20px">' + list.map(item => '<li>' + inline(item) + '</li>').join('') + '</ul>')
    list = []
  }
  const flush = () => { flushParagraph(); flushList() }
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line)
    if (!line.trim()) flush()
    else if (heading) { flush(); out.push('<h2 style="font-size:17px;margin:16px 0 8px">' + inline(heading[1]) + '</h2>') }
    else if (item) { flushParagraph(); list.push(item[1]) }
    else { flushList(); paragraph.push(line) }
  }
  flush()
  return out.join('\n')
}

/** Plantilla: asunto, cuerpo completo y pie con el enlace a la misión y la baja. */
export function renderSelfEmail(input: SelfEmailInput & { missionTitle: string; missionUrl?: string; unsubscribeUrl?: string }): RenderedEmail {
  const subject = input.subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 150)
  const why = 'Te lo envía Nexo porque se lo pediste en «' + input.missionTitle + '».'
  const links = [input.missionUrl && ['Ver la misión', input.missionUrl], input.unsubscribeUrl && ['Darte de baja de estos emails', input.unsubscribeUrl]]
    .filter((l): l is [string, string] => !!l)
  const text = input.body.trim() + '\n\n—\n' + why + '\n' + links.map(([label, url]) => label + ': ' + url).join('\n')
  const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>' + escape(subject) + '</title></head><body style="margin:0;padding:24px;background:#f6f6f4;color:#1d1d1b;font:15px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">' +
    '<div style="max-width:640px;margin:0 auto;background:#fff;border-radius:14px;padding:24px">' + bodyHtml(input.body) +
    '<hr style="border:0;border-top:1px solid #e4e4e0;margin:20px 0"><p style="margin:0;color:#6b6b66;font-size:13px">' + escape(why) +
    (links.length ? '<br>' + links.map(([label, url]) => '<a href="' + escape(url) + '" style="color:#1d1d1b">' + escape(label) + '</a>').join(' · ') : '') +
    '</p></div></body></html>'
  return { subject, text, html }
}

const b64lines = (value: string) => Buffer.from(value, 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''

/** Mensaje MIME multipart/alternative (texto y HTML), codificado para la API de Gmail. */
export function selfMime(email: RenderedEmail & { to: string; from?: string; listUnsubscribe?: string }) {
  if (!validSelfAddress(email.to)) throw new Problem(400, 'Destinatario no válido.')
  const boundary = 'nexo-' + randomUUID()
  const headers = [
    ...(email.from ? ['From: ' + email.from] : []), 'To: ' + email.to,
    'Subject: =?UTF-8?B?' + Buffer.from(email.subject, 'utf8').toString('base64') + '?=',
    'Message-ID: <' + randomUUID() + '@nexo.invalid>', 'MIME-Version: 1.0', 'Auto-Submitted: auto-generated',
    ...(email.listUnsubscribe ? ['List-Unsubscribe: <' + email.listUnsubscribe + '>'] : []),
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
  ]
  const part = (type: string, body: string) => ['--' + boundary, 'Content-Type: ' + type + '; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64lines(body)].join('\r\n')
  const raw = [...headers, '', part('text/plain', email.text), part('text/html', email.html), '--' + boundary + '--', ''].join('\r\n')
  return Buffer.from(raw, 'utf8').toString('base64url')
}

/** Por dónde sale: el remitente propio de Nexo (secreto `NEXO_EMAIL_SECRET`) o el Gmail que el usuario conectó. */
export interface SelfEmailTransport {
  readonly name: string
  available(uid: string): Promise<boolean>
  /** `raw`: mensaje MIME en base64url. `email`: lo mismo por partes, para transportes que componen el suyo. */
  send(uid: string, raw: string, email: RenderedEmail & { to: string }): Promise<{ id?: string }>
}

/** Fallo del proveedor que merece reintento (5xx o red). */
export class TransientEmailError extends Error {}

type Options = {
  store: Pick<RunnerStore, 'get' | 'change' | 'user' | 'mission'>
  transports: SelfEmailTransport[]
  origin?: string
  dailyLimit?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export class SelfEmailService {
  private readonly options: Required<Pick<Options, 'dailyLimit' | 'now' | 'sleep'>> & Options
  constructor(options: Options) {
    this.options = { dailyLimit: SELF_EMAIL_DAILY_LIMIT, now: Date.now, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), ...options }
  }
  prefsPath(uid: string) { return this.options.store.user(uid) + '/settings/email' }
  async prefs(uid: string) { return await this.options.store.get<EmailPrefs>(this.prefsPath(uid)) ?? { updatedAt: 0 } }
  async setSubscribed(uid: string, subscribed: boolean) {
    const at = this.options.now()
    const prefs: EmailPrefs = subscribed ? { updatedAt: at } : { unsubscribedAt: at, updatedAt: at }
    await this.options.store.change(async tx => { tx.set(this.prefsPath(uid), prefs) })
    console.log(JSON.stringify({ event: 'email.self.subscription', subscribed }))
    return prefs
  }
  async transport(uid: string) {
    for (const t of this.options.transports) if (await t.available(uid).catch(() => false)) return t
    return undefined
  }
  unsubscribeUrl() {
    return this.options.origin ? new URL('/v1/email/baja', this.options.origin).href : undefined
  }

  /**
   * Envía (o, en sombra, solo prepara) el email de una misión al propio usuario. `toolUseId` hace la llamada idempotente:
   * la misma llamada devuelve lo mismo y nunca se envía dos veces.
   */
  async send(m: F1Mission, toolUseId: string, input: SelfEmailInput, mode: 'shadow' | 'on'): Promise<{ sent: boolean; shadow?: boolean; text: string }> {
    const uid = m.userId
    if (!validSelfAddress(m.selfEmail)) return { sent: false, text: 'No tengo una dirección de email verificada de esta persona. Dale el resultado en la conversación.' }
    if ((await this.prefs(uid)).unsubscribedAt) return { sent: false, text: 'Esta persona se dio de baja de los emails de Nexo. Dale el resultado en la conversación.' }
    const transport = mode === 'on' ? await this.transport(uid) : undefined
    if (mode === 'on' && !transport) return { sent: false, text: 'Ahora no hay forma de enviar emails (ni remitente de Nexo ni Gmail conectado). Dale el resultado en la conversación y dile que puede conectar Gmail en Ajustes.' }
    const at = this.options.now()
    const id = toolUseId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120)
    const recordPath = this.options.store.mission(uid, m.id) + '/emails/' + id
    const dayPath = this.options.store.user(uid) + '/usageDays/' + new Date(at).toISOString().slice(0, 10)
    const missionPath = this.options.store.mission(uid, m.id)
    const reserved = await this.options.store.change(async tx => {
      const previous = await tx.get<SelfEmailRecord>(recordPath)
      if (previous) return { previous }
      const current = await tx.get<F1Mission>(missionPath)
      if (!current || current.launchSeq !== m.launchSeq) throw new Problem(409, 'La ejecución ya no es la actual.')
      if (current.selfEmailSeq === current.launchSeq) return { refused: 'Ya enviaste un email en esta ejecución: no mandes otro. Si hace falta, dilo en la conversación.' }
      const day = await tx.get<{ selfEmails?: number } & Record<string, unknown>>(dayPath)
      if ((day?.selfEmails ?? 0) >= this.options.dailyLimit) return { refused: `Hoy ya se enviaron ${this.options.dailyLimit} emails a esta persona, el máximo diario. Dale el resultado en la conversación.` }
      const record: SelfEmailRecord = { id, toolUseId, launchSeq: current.launchSeq, state: mode === 'on' ? 'pending' : 'shadow',
        subject: input.subject.slice(0, 150), createdAt: at, expireAt: at + SELF_EMAIL_RETENTION_MS, ...(transport ? { transport: transport.name } : {}) }
      tx.set(recordPath, record)
      if (mode === 'on') {
        tx.set(dayPath, { costMicroCents: 0, extraCents: 0, ...day, selfEmails: (day?.selfEmails ?? 0) + 1 })
        tx.set(missionPath, { ...current, selfEmailSeq: current.launchSeq })
      }
      return { record }
    })
    if ('previous' in reserved && reserved.previous) return this.replay(reserved.previous)
    if ('refused' in reserved && reserved.refused) return { sent: false, text: reserved.refused }
    const rendered = renderSelfEmail({ ...input, missionTitle: m.title, ...this.links(m) })
    if (mode === 'shadow') {
      console.log(JSON.stringify({ event: 'email.self', mode, missionId: m.id, state: 'shadow', htmlBytes: rendered.html.length }))
      return { sent: false, shadow: true, text: 'Email preparado pero NO enviado: el envío está en modo de prueba. Da el resultado completo en la conversación.' }
    }
    const listUnsubscribe = this.unsubscribeUrl()
    const raw = selfMime({ ...rendered, to: m.selfEmail, ...(listUnsubscribe ? { listUnsubscribe } : {}) })
    let providerId: string | undefined
    for (let attempt = 0; ; attempt++) {
      try { providerId = (await transport!.send(uid, raw, { ...rendered, to: m.selfEmail })).id; break }
      catch (error) {
        if (error instanceof TransientEmailError && attempt < 2) { await this.options.sleep(1_000 * 2 ** attempt); continue }
        // Error claro del proveedor: no salió. Se libera la ejecución para poder reintentarlo con otra llamada.
        await this.finish(m, recordPath, { state: 'failed' }, true)
        console.log(JSON.stringify({ event: 'email.self', mode, missionId: m.id, state: 'failed', transport: transport!.name, error: error instanceof Error ? error.constructor.name : typeof error }))
        return { sent: false, text: 'No he podido enviar el email (' + (error instanceof Error ? error.message.slice(0, 120) : 'error') + '). Dale el resultado en la conversación.' }
      }
    }
    await this.finish(m, recordPath, { state: 'sent', sentAt: this.options.now(), ...(providerId ? { providerId } : {}) })
    console.log(JSON.stringify({ event: 'email.self', mode, missionId: m.id, state: 'sent', transport: transport!.name }))
    return { sent: true, text: 'Email enviado a la persona (a su dirección verificada) con el asunto «' + rendered.subject + '».' }
  }

  private links(m: F1Mission) {
    const origin = this.options.origin
    return origin ? { missionUrl: new URL('/chat?m=' + m.id, origin).href, unsubscribeUrl: this.unsubscribeUrl()! } : {}
  }
  private async finish(m: F1Mission, recordPath: string, change: Partial<SelfEmailRecord>, release = false) {
    await this.options.store.change(async tx => {
      const record = await tx.get<SelfEmailRecord>(recordPath)
      if (record) tx.set(recordPath, { ...record, ...change })
      if (!release) return
      const missionPath = this.options.store.mission(m.userId, m.id)
      const current = await tx.get<F1Mission>(missionPath)
      if (current?.selfEmailSeq === m.launchSeq) { const { selfEmailSeq: _, ...rest } = current; tx.set(missionPath, rest) }
    })
  }
  private replay(record: SelfEmailRecord): { sent: boolean; shadow?: boolean; text: string } {
    if (record.state === 'sent') return { sent: true, text: 'Email ya enviado con el asunto «' + record.subject + '». No lo repitas.' }
    if (record.state === 'shadow') return { sent: false, shadow: true, text: 'Email preparado pero NO enviado (modo de prueba).' }
    if (record.state === 'failed') return { sent: false, text: 'Ese envío falló. Dale el resultado en la conversación.' }
    return { sent: false, text: 'No se pudo confirmar un envío anterior. No se repetirá automáticamente; dale el resultado en la conversación.' }
  }
}
