import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { FetchLike } from '../oauth.ts'

const gmailSearchInput = z.object({
  query: z.string().trim().min(1).max(500),
  maxResults: z.number().int().min(1).max(25).default(10),
}).strict()

const gmailReadInput = z.object({
  messageId: z.string().trim().min(1).max(200),
}).strict()

const gmailComposeInput = z.object({
  to: z.string().trim().min(3).max(320),
  subject: z.string().trim().min(1).max(300),
  body: z.string().min(1).max(50_000),
  threadId: z.string().trim().min(1).max(200).optional(),
}).strict()

const gmailLabelInput = z.object({
  messageId: z.string().trim().min(1).max(200),
  addLabelIds: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  removeLabelIds: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
}).strict().refine(v => (v.addLabelIds?.length ?? 0) + (v.removeLabelIds?.length ?? 0) > 0, {
  message: 'Indica al menos una etiqueta para añadir o retirar.',
})

export function buildMimeMessage({ to, subject, body }: { to: string; subject: string; body: string }) {
  if (/[\r\n]/.test(to) || !/^[^<>\s@,;]+@[^<>\s@,;]+$/.test(to)) {
    throw new Error('Destinatario de correo no válido.')
  }
  if (/[\r\n]/.test(subject)) {
    throw new Error('Asunto de correo no válido.')
  }
  const encodedSubject = Buffer.from(subject, 'utf8').toString('base64')
  const bodyLines = Buffer.from(body, 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''
  const raw = [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${encodedSubject}?=`,
    `Message-ID: <${randomUUID()}@nexo.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    bodyLines,
  ].join('\r\n')
  return Buffer.from(raw, 'utf8').toString('base64url')
}

function headerValue(headers: { name?: string; value?: string }[] | undefined, name: string) {
  return headers?.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value ?? ''
}

function decodeGmailBody(payload: Record<string, unknown> | undefined): string {
  if (!payload) return ''
  const body = payload.body as { data?: string } | undefined
  if (body?.data && (!payload.mimeType || payload.mimeType === 'text/plain')) {
    return Buffer.from(body.data, 'base64url').toString('utf8')
  }
  const parts = payload.parts as Record<string, unknown>[] | undefined
  if (Array.isArray(parts)) {
    const plain = parts.find(p => p.mimeType === 'text/plain')
    if (plain) return decodeGmailBody(plain)
    for (const part of parts) {
      const text = decodeGmailBody(part)
      if (text) return text
    }
  }
  return body?.data ? Buffer.from(body.data, 'base64url').toString('utf8') : ''
}

export async function executeGmailTool(
  toolName: string,
  input: Record<string, unknown>,
  accessToken: string,
  fetchFn: FetchLike = fetch,
): Promise<unknown> {
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
  const base = 'https://gmail.googleapis.com/gmail/v1/users/me'

  switch (toolName) {
    case 'gmail.search': {
      const args = gmailSearchInput.parse(input)
      const params = new URLSearchParams({ q: args.query, maxResults: String(args.maxResults) })
      const res = await fetchFn(`${base}/messages?${params}`, { headers })
      if (!res.ok) throw new Error(`Error al buscar en Gmail (${res.status}).`)
      const data = await res.json() as { messages?: { id: string; threadId: string }[] }
      const ids = data.messages ?? []
      const summaries = await Promise.all(ids.slice(0, args.maxResults).map(async item => {
        const metaRes = await fetchFn(`${base}/messages/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`, { headers })
        if (!metaRes.ok) return { id: item.id, threadId: item.threadId }
        const msg = await metaRes.json() as { id: string; threadId: string; snippet?: string; payload?: { headers?: { name?: string; value?: string }[] } }
        return {
          id: msg.id,
          threadId: msg.threadId,
          from: headerValue(msg.payload?.headers, 'From'),
          subject: headerValue(msg.payload?.headers, 'Subject'),
          date: headerValue(msg.payload?.headers, 'Date'),
          snippet: msg.snippet ?? '',
        }
      }))
      return { messages: summaries, total: summaries.length }
    }
    case 'gmail.read': {
      const args = gmailReadInput.parse(input)
      const res = await fetchFn(`${base}/messages/${encodeURIComponent(args.messageId)}?format=full`, { headers })
      if (!res.ok) throw new Error(`Error al leer el correo en Gmail (${res.status}).`)
      const msg = await res.json() as {
        id: string; threadId: string; labelIds?: string[]; snippet?: string
        payload?: { headers?: { name?: string; value?: string }[] } & Record<string, unknown>
      }
      return {
        id: msg.id,
        threadId: msg.threadId,
        from: headerValue(msg.payload?.headers, 'From'),
        to: headerValue(msg.payload?.headers, 'To'),
        subject: headerValue(msg.payload?.headers, 'Subject'),
        date: headerValue(msg.payload?.headers, 'Date'),
        labels: msg.labelIds ?? [],
        snippet: msg.snippet ?? '',
        body: decodeGmailBody(msg.payload),
      }
    }
    case 'gmail.draft': {
      const args = gmailComposeInput.parse(input)
      const raw = buildMimeMessage(args)
      const res = await fetchFn(`${base}/drafts`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ message: { raw, ...(args.threadId ? { threadId: args.threadId } : {}) } }),
      })
      if (!res.ok) throw new Error(`Error al crear borrador en Gmail (${res.status}).`)
      const data = await res.json() as { id: string; message?: { id?: string; threadId?: string } }
      return { draftId: data.id, messageId: data.message?.id, threadId: data.message?.threadId ?? args.threadId, to: args.to, subject: args.subject, status: 'drafted' }
    }
    case 'gmail.send': {
      const args = gmailComposeInput.parse(input)
      const raw = buildMimeMessage(args)
      const res = await fetchFn(`${base}/messages/send`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ raw, ...(args.threadId ? { threadId: args.threadId } : {}) }),
      })
      if (!res.ok) throw new Error(`Error al enviar el correo en Gmail (${res.status}).`)
      const data = await res.json() as { id: string; threadId?: string }
      return { messageId: data.id, threadId: data.threadId ?? args.threadId, to: args.to, subject: args.subject, status: 'sent' }
    }
    case 'gmail.label': {
      const args = gmailLabelInput.parse(input)
      const res = await fetchFn(`${base}/messages/${encodeURIComponent(args.messageId)}/modify`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...(args.addLabelIds ? { addLabelIds: args.addLabelIds } : {}),
          ...(args.removeLabelIds ? { removeLabelIds: args.removeLabelIds } : {}),
        }),
      })
      if (!res.ok) throw new Error(`Error al etiquetar el correo en Gmail (${res.status}).`)
      const data = await res.json() as { id: string; labelIds?: string[] }
      return { messageId: data.id, labels: data.labelIds ?? [], status: 'updated' }
    }
    default:
      throw new Error(`Herramienta de Gmail desconocida: ${toolName}`)
  }
}
