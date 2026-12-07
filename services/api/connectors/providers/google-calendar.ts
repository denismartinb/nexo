import { z } from 'zod'
import type { FetchLike } from '../oauth.ts'

const calendarListInput = z.object({
  timeMin: z.string().trim().min(1),
  timeMax: z.string().trim().min(1),
  calendarId: z.string().trim().min(1).default('primary'),
  query: z.string().trim().max(300).optional(),
  maxResults: z.number().int().min(1).max(50).default(20),
}).strict()

const calendarCreateInput = z.object({
  summary: z.string().trim().min(1).max(300),
  start: z.string().trim().min(1),
  end: z.string().trim().min(1),
  description: z.string().max(4000).optional(),
  location: z.string().max(500).optional(),
  attendees: z.array(z.email()).max(50).optional(),
  calendarId: z.string().trim().min(1).default('primary'),
}).strict()

const calendarUpdateInput = z.object({
  eventId: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(300).optional(),
  start: z.string().trim().min(1).optional(),
  end: z.string().trim().min(1).optional(),
  description: z.string().max(4000).optional(),
  location: z.string().max(500).optional(),
  calendarId: z.string().trim().min(1).default('primary'),
}).strict()

export async function executeGoogleCalendarTool(
  toolName: string,
  input: Record<string, unknown>,
  accessToken: string,
  fetchFn: FetchLike = fetch,
): Promise<unknown> {
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
  const base = 'https://www.googleapis.com/calendar/v3/calendars'

  switch (toolName) {
    case 'calendar.list': {
      const args = calendarListInput.parse(input)
      const params = new URLSearchParams({
        timeMin: args.timeMin,
        timeMax: args.timeMax,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: String(args.maxResults),
        ...(args.query ? { q: args.query } : {}),
      })
      const res = await fetchFn(`${base}/${encodeURIComponent(args.calendarId)}/events?${params}`, { headers })
      if (!res.ok) throw new Error(`Error al consultar Google Calendar (${res.status}).`)
      const data = await res.json() as {
        items?: {
          id: string; summary?: string; description?: string; location?: string
          start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }
          attendees?: { email?: string; responseStatus?: string }[]
        }[]
      }
      const events = (data.items ?? []).map(item => ({
        id: item.id,
        summary: item.summary ?? 'Sin título',
        start: item.start?.dateTime ?? item.start?.date ?? '',
        end: item.end?.dateTime ?? item.end?.date ?? '',
        ...(item.location ? { location: item.location } : {}),
        ...(item.description ? { description: item.description } : {}),
        attendees: (item.attendees ?? []).map(a => a.email).filter(Boolean),
      }))
      return { events, total: events.length }
    }
    case 'calendar.create': {
      const args = calendarCreateInput.parse(input)
      const res = await fetchFn(`${base}/${encodeURIComponent(args.calendarId)}/events`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          summary: args.summary,
          start: { dateTime: args.start },
          end: { dateTime: args.end },
          ...(args.description ? { description: args.description } : {}),
          ...(args.location ? { location: args.location } : {}),
          ...(args.attendees ? { attendees: args.attendees.map(email => ({ email })) } : {}),
        }),
      })
      if (!res.ok) throw new Error(`Error al crear evento en Google Calendar (${res.status}).`)
      const created = await res.json() as { id: string; summary?: string; htmlLink?: string }
      return { eventId: created.id, summary: created.summary ?? args.summary, start: args.start, end: args.end, htmlLink: created.htmlLink, status: 'created' }
    }
    case 'calendar.update': {
      const args = calendarUpdateInput.parse(input)
      const patch: Record<string, unknown> = {}
      if (args.summary !== undefined) patch.summary = args.summary
      if (args.start !== undefined) patch.start = { dateTime: args.start }
      if (args.end !== undefined) patch.end = { dateTime: args.end }
      if (args.description !== undefined) patch.description = args.description
      if (args.location !== undefined) patch.location = args.location
      const res = await fetchFn(`${base}/${encodeURIComponent(args.calendarId)}/events/${encodeURIComponent(args.eventId)}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error(`Error al modificar evento en Google Calendar (${res.status}).`)
      const updated = await res.json() as { id: string; summary?: string }
      return { eventId: updated.id, summary: updated.summary ?? args.summary, status: 'updated' }
    }
    default:
      throw new Error(`Herramienta de Google Calendar desconocida: ${toolName}`)
  }
}
