import { randomUUID } from 'node:crypto'
import type { ConnectorProvider } from '../manifest.ts'
import { buildMimeMessage } from './gmail.ts'

export type DoubleGmailMessage = {
  id: string
  threadId: string
  from: string
  to: string
  subject: string
  date: string
  snippet: string
  body: string
  labels: string[]
}

export type DoubleCalendarEvent = {
  id: string
  summary: string
  start: string
  end: string
  location?: string
  description?: string
  attendees: string[]
}

export type DoubleDriveFile = {
  id: string
  name: string
  mimeType: string
  modifiedTime: string
  webViewLink: string
  content: string
}

export type DoubleSlackChannel = {
  id: string
  name: string
  isPrivate: boolean
  topic: string
  messages: { ts: string; user: string; text: string; threadTs?: string }[]
}

export type DoubleUserState = {
  gmail: {
    messages: DoubleGmailMessage[]
    drafts: { draftId: string; to: string; subject: string; body: string; threadId?: string }[]
    sent: { messageId: string; to: string; subject: string; body: string; threadId?: string }[]
  }
  calendar: {
    events: DoubleCalendarEvent[]
  }
  drive: {
    files: DoubleDriveFile[]
  }
  slack: {
    channels: DoubleSlackChannel[]
  }
}

function defaultState(now: () => number): DoubleUserState {
  const tomorrow = new Date(now() + 86_400_000)
  const yyyy = tomorrow.getUTCFullYear()
  const mm = String(tomorrow.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(tomorrow.getUTCDate()).padStart(2, '0')
  const datePrefix = `${yyyy}-${mm}-${dd}`
  const todayIso = new Date(now()).toISOString()

  return {
    gmail: {
      messages: [
        {
          id: 'msg-ana-01',
          threadId: 'thread-ana-01',
          from: 'Ana López <ana@equipo.ejemplo>',
          to: 'local@localhost',
          subject: 'Confirmación reunión de diseño mañana',
          date: todayIso,
          snippet: 'Hola, ¿confirmas que nos vemos mañana a las 10:00 para revisar la propuesta?',
          body: 'Hola,\n\n¿Confirmas que nos vemos mañana a las 10:00 para revisar la propuesta del cliente?\n\nUn abrazo,\nAna',
          labels: ['INBOX', 'UNREAD'],
        },
        {
          id: 'msg-carlos-02',
          threadId: 'thread-carlos-02',
          from: 'Carlos Ruiz <carlos@equipo.ejemplo>',
          to: 'local@localhost',
          subject: 'Presupuesto Q1 actualizado',
          date: todayIso,
          snippet: 'Te comparto las cifras actualizadas del primer trimestre en Drive.',
          body: 'Hola,\n\nHe subido el documento de presupuesto Q1 a Drive para revisarlo antes del viernes.\n\nCarlos',
          labels: ['INBOX'],
        },
      ],
      drafts: [],
      sent: [],
    },
    calendar: {
      events: [
        {
          id: 'evt-diseno-01',
          summary: 'Revisión de propuesta con Ana',
          start: `${datePrefix}T10:00:00+01:00`,
          end: `${datePrefix}T10:45:00+01:00`,
          location: 'Sala Brisa / Google Meet',
          description: 'Repasar los entregables de diseño y validar hitos.',
          attendees: ['ana@equipo.ejemplo'],
        },
        {
          id: 'evt-producto-02',
          summary: 'Comité semanal de producto',
          start: `${datePrefix}T16:00:00+01:00`,
          end: `${datePrefix}T17:00:00+01:00`,
          location: 'Google Meet',
          description: 'Seguimiento de objetivos Q1 y métricas.',
          attendees: ['carlos@equipo.ejemplo', 'marta@equipo.ejemplo'],
        },
      ],
    },
    drive: {
      files: [
        {
          id: 'file-q1-01',
          name: 'Presupuesto Q1 2027',
          mimeType: 'application/vnd.google-apps.document',
          modifiedTime: todayIso,
          webViewLink: 'https://docs.google.com/document/d/file-q1-01/edit',
          content: 'Resumen de presupuesto Q1: Infraestructura 4.200 €, Licencias 1.800 €, Margen disponible 2.500 €.',
        },
      ],
    },
    slack: {
      channels: [
        {
          id: 'C01GENERAL',
          name: 'general',
          isPrivate: false,
          topic: 'Avisos del equipo',
          messages: [
            { ts: '1700000001.000100', user: 'U_ANA', text: 'Recordatorio: mañana a las 10:00 revisamos la propuesta.' },
            { ts: '1700000002.000200', user: 'U_CARLOS', text: 'Subido el borrador de presupuesto Q1 a Drive.' },
          ],
        },
        {
          id: 'C02PRODUCTO',
          name: 'producto',
          isPrivate: false,
          topic: 'Hoja de ruta y lanzamientos',
          messages: [
            { ts: '1700000003.000100', user: 'U_MARTA', text: 'La fase 2 de conectores va en tiempo.' },
          ],
        },
      ],
    },
  }
}

export class ConnectorDoubles {
  private readonly users = new Map<string, DoubleUserState>()
  private readonly now: () => number
  constructor(now = Date.now) {
    this.now = now
  }
  stateFor(uid: string): DoubleUserState {
    let state = this.users.get(uid)
    if (!state) {
      state = defaultState(this.now)
      this.users.set(uid, state)
    }
    return state
  }
  async execute(uid: string, provider: ConnectorProvider, toolName: string, input: Record<string, unknown>): Promise<unknown> {
    const state = this.stateFor(uid)
    switch (provider) {
      case 'gmail':
        return this.executeGmail(state, toolName, input)
      case 'google_calendar':
        return this.executeCalendar(state, toolName, input)
      case 'google_drive':
        return this.executeDrive(state, toolName, input)
      case 'slack':
        return this.executeSlack(state, toolName, input)
    }
  }
  private executeGmail(state: DoubleUserState, toolName: string, input: Record<string, unknown>) {
    switch (toolName) {
      case 'gmail.search': {
        const query = String(input.query ?? '').toLowerCase()
        const max = Number(input.maxResults ?? 10)
        const tokens = query.replace(/from:|to:|subject:|is:/g, '').split(/\s+/).filter(Boolean)
        const matches = state.gmail.messages.filter(m => {
          const hay = `${m.from} ${m.subject} ${m.snippet} ${m.body} ${m.labels.join(' ')}`.toLowerCase()
          return !tokens.length || tokens.every(t => hay.includes(t))
        }).slice(0, max)
        return {
          messages: matches.map(({ id, threadId, from, subject, date, snippet }) => ({ id, threadId, from, subject, date, snippet })),
          total: matches.length,
        }
      }
      case 'gmail.read': {
        const id = String(input.messageId ?? '')
        const found = state.gmail.messages.find(m => m.id === id)
        if (!found) throw new Error(`Correo no encontrado: ${id}`)
        return { ...found }
      }
      case 'gmail.draft': {
        const to = String(input.to ?? ''), subject = String(input.subject ?? ''), body = String(input.body ?? '')
        const threadId = typeof input.threadId === 'string' ? input.threadId : undefined
        buildMimeMessage({ to, subject, body })
        const draft = { draftId: 'draft-' + randomUUID().slice(0, 8), to, subject, body, ...(threadId ? { threadId } : {}) }
        state.gmail.drafts.push(draft)
        return { ...draft, status: 'drafted' }
      }
      case 'gmail.send': {
        const to = String(input.to ?? ''), subject = String(input.subject ?? ''), body = String(input.body ?? '')
        const threadId = typeof input.threadId === 'string' ? input.threadId : undefined
        buildMimeMessage({ to, subject, body })
        const sent = { messageId: 'sent-' + randomUUID().slice(0, 8), to, subject, body, ...(threadId ? { threadId } : {}) }
        state.gmail.sent.push(sent)
        return { ...sent, status: 'sent' }
      }
      case 'gmail.label': {
        const id = String(input.messageId ?? '')
        const found = state.gmail.messages.find(m => m.id === id)
        if (!found) throw new Error(`Correo no encontrado: ${id}`)
        const add = Array.isArray(input.addLabelIds) ? input.addLabelIds.map(String) : []
        const remove = new Set(Array.isArray(input.removeLabelIds) ? input.removeLabelIds.map(String) : [])
        found.labels = [...new Set([...found.labels.filter(l => !remove.has(l)), ...add])]
        return { messageId: found.id, labels: found.labels, status: 'updated' }
      }
      default:
        throw new Error(`Herramienta desconocida: ${toolName}`)
    }
  }
  private executeCalendar(state: DoubleUserState, toolName: string, input: Record<string, unknown>) {
    switch (toolName) {
      case 'calendar.list': {
        const min = Date.parse(String(input.timeMin ?? ''))
        const max = Date.parse(String(input.timeMax ?? ''))
        const query = typeof input.query === 'string' ? input.query.toLowerCase() : ''
        const events = state.calendar.events.filter(evt => {
          const start = Date.parse(evt.start)
          const inRange = (!Number.isFinite(min) || start >= min) && (!Number.isFinite(max) || start <= max)
          const matchesQuery = !query || `${evt.summary} ${evt.description ?? ''}`.toLowerCase().includes(query)
          return inRange && matchesQuery
        })
        return { events, total: events.length }
      }
      case 'calendar.create': {
        const evt: DoubleCalendarEvent = {
          id: 'evt-' + randomUUID().slice(0, 8),
          summary: String(input.summary ?? ''),
          start: String(input.start ?? ''),
          end: String(input.end ?? ''),
          ...(typeof input.location === 'string' ? { location: input.location } : {}),
          ...(typeof input.description === 'string' ? { description: input.description } : {}),
          attendees: Array.isArray(input.attendees) ? input.attendees.map(String) : [],
        }
        state.calendar.events.push(evt)
        return { eventId: evt.id, summary: evt.summary, start: evt.start, end: evt.end, status: 'created' }
      }
      case 'calendar.update': {
        const id = String(input.eventId ?? '')
        const found = state.calendar.events.find(e => e.id === id)
        if (!found) throw new Error(`Evento no encontrado: ${id}`)
        if (typeof input.summary === 'string') found.summary = input.summary
        if (typeof input.start === 'string') found.start = input.start
        if (typeof input.end === 'string') found.end = input.end
        if (typeof input.location === 'string') found.location = input.location
        if (typeof input.description === 'string') found.description = input.description
        return { eventId: found.id, summary: found.summary, status: 'updated' }
      }
      default:
        throw new Error(`Herramienta desconocida: ${toolName}`)
    }
  }
  private executeDrive(state: DoubleUserState, toolName: string, input: Record<string, unknown>) {
    switch (toolName) {
      case 'drive.search': {
        const q = String(input.query ?? '').toLowerCase()
        const files = state.drive.files.filter(f => f.name.toLowerCase().includes(q) || f.content.toLowerCase().includes(q))
          .map(({ id, name, mimeType, modifiedTime, webViewLink }) => ({ id, name, mimeType, modifiedTime, webViewLink }))
        return { files, total: files.length }
      }
      case 'drive.read': {
        const id = String(input.fileId ?? '')
        const found = state.drive.files.find(f => f.id === id)
        if (!found) throw new Error(`Archivo no encontrado: ${id}`)
        return { ...found }
      }
      case 'drive.create_doc': {
        const doc: DoubleDriveFile = {
          id: 'file-' + randomUUID().slice(0, 8),
          name: String(input.title ?? ''),
          mimeType: 'application/vnd.google-apps.document',
          modifiedTime: new Date(this.now()).toISOString(),
          webViewLink: `https://docs.google.com/document/d/file-new/edit`,
          content: String(input.content ?? ''),
        }
        state.drive.files.push(doc)
        return { fileId: doc.id, title: doc.name, webViewLink: doc.webViewLink, status: 'created' }
      }
      default:
        throw new Error(`Herramienta desconocida: ${toolName}`)
    }
  }
  private executeSlack(state: DoubleUserState, toolName: string, input: Record<string, unknown>) {
    switch (toolName) {
      case 'slack.list_channels':
        return {
          channels: state.slack.channels.map(({ id, name, isPrivate, topic }) => ({ id, name, isPrivate, topic })),
          total: state.slack.channels.length,
        }
      case 'slack.read_channel': {
        const id = String(input.channelId ?? '')
        const channel = state.slack.channels.find(c => c.id === id)
        if (!channel) throw new Error(`Canal no encontrado: ${id}`)
        return { channelId: channel.id, messages: channel.messages, total: channel.messages.length }
      }
      case 'slack.send': {
        const id = String(input.channelId ?? '')
        const channel = state.slack.channels.find(c => c.id === id)
        if (!channel) throw new Error(`Canal no encontrado: ${id}`)
        const msg = {
          ts: `${Math.floor(this.now() / 1000)}.000100`,
          user: 'U_SELF',
          text: String(input.text ?? ''),
          ...(typeof input.threadTs === 'string' ? { threadTs: input.threadTs } : {}),
        }
        channel.messages.push(msg)
        return { channelId: channel.id, ts: msg.ts, status: 'sent' }
      }
      default:
        throw new Error(`Herramienta desconocida: ${toolName}`)
    }
  }
}
