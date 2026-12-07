import { z } from 'zod'
import type { FetchLike } from '../oauth.ts'

const slackListInput = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  types: z.string().trim().default('public_channel,private_channel'),
}).strict()

const slackReadInput = z.object({
  channelId: z.string().trim().min(1).max(100),
  limit: z.number().int().min(1).max(50).default(20),
}).strict()

const slackSendInput = z.object({
  channelId: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(4000),
  threadTs: z.string().trim().min(1).max(50).optional(),
}).strict()

export async function executeSlackTool(
  toolName: string,
  input: Record<string, unknown>,
  accessToken: string,
  fetchFn: FetchLike = fetch,
): Promise<unknown> {
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=utf-8' }

  switch (toolName) {
    case 'slack.list_channels': {
      const args = slackListInput.parse(input)
      const params = new URLSearchParams({ limit: String(args.limit), types: args.types, exclude_archived: 'true' })
      const res = await fetchFn(`https://slack.com/api/conversations.list?${params}`, { headers })
      if (!res.ok) throw new Error(`Error al listar canales de Slack (${res.status}).`)
      const data = await res.json() as { ok?: boolean; error?: string; channels?: { id: string; name: string; is_private?: boolean; topic?: { value?: string } }[] }
      if (!data.ok) throw new Error(`Slack rechazó la consulta (${data.error ?? 'error'}).`)
      const channels = (data.channels ?? []).map(c => ({
        id: c.id,
        name: c.name,
        isPrivate: !!c.is_private,
        topic: c.topic?.value ?? '',
      }))
      return { channels, total: channels.length }
    }
    case 'slack.read_channel': {
      const args = slackReadInput.parse(input)
      const params = new URLSearchParams({ channel: args.channelId, limit: String(args.limit) })
      const res = await fetchFn(`https://slack.com/api/conversations.history?${params}`, { headers })
      if (!res.ok) throw new Error(`Error al leer canal de Slack (${res.status}).`)
      const data = await res.json() as { ok?: boolean; error?: string; messages?: { ts: string; user?: string; text?: string; thread_ts?: string }[] }
      if (!data.ok) throw new Error(`Slack rechazó la lectura del canal (${data.error ?? 'error'}).`)
      const messages = (data.messages ?? []).map(m => ({
        ts: m.ts,
        user: m.user ?? '',
        text: m.text ?? '',
        ...(m.thread_ts ? { threadTs: m.thread_ts } : {}),
      }))
      return { channelId: args.channelId, messages, total: messages.length }
    }
    case 'slack.send': {
      const args = slackSendInput.parse(input)
      const res = await fetchFn('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          channel: args.channelId,
          text: args.text,
          ...(args.threadTs ? { thread_ts: args.threadTs } : {}),
        }),
      })
      if (!res.ok) throw new Error(`Error al enviar mensaje en Slack (${res.status}).`)
      const data = await res.json() as { ok?: boolean; error?: string; ts?: string; channel?: string }
      if (!data.ok) throw new Error(`Slack rechazó el envío (${data.error ?? 'error'}).`)
      return { channelId: data.channel ?? args.channelId, ts: data.ts, status: 'sent' }
    }
    default:
      throw new Error(`Herramienta de Slack desconocida: ${toolName}`)
  }
}
