import { z } from 'zod'

export const connectorProviders = ['gmail', 'google_calendar', 'google_drive', 'slack'] as const
export type ConnectorProvider = (typeof connectorProviders)[number]
export const connectorProviderSchema = z.enum(connectorProviders)

export type ToolRisk = 'read' | 'draft' | 'send' | 'modify' | 'delete'
export type PolicyDecision = 'allow' | 'ask' | 'deny'

export type ConnectorToolManifest = {
  name: string
  title: string
  description: string
  risk: ToolRisk
  policy: 'allow' | 'ask'
  inputSchema: Record<string, unknown>
}

export type ConnectorScopeLabel = {
  scope: string
  label: string
}

export type ConnectorManifest = {
  provider: ConnectorProvider
  displayName: string
  description: string
  authKind: 'oauth2'
  scopes: ConnectorScopeLabel[]
  tools: ConnectorToolManifest[]
}

export const connectorManifests: Record<ConnectorProvider, ConnectorManifest> = {
  gmail: {
    provider: 'gmail',
    displayName: 'Gmail',
    description: 'Busca, lee y redacta borradores. Enviar o etiquetar correos pide tu aprobación.',
    authKind: 'oauth2',
    scopes: [
      { scope: 'https://www.googleapis.com/auth/gmail.readonly', label: 'Leer correos y hilos' },
      { scope: 'https://www.googleapis.com/auth/gmail.compose', label: 'Crear borradores y enviar correos con tu aprobación' },
      { scope: 'https://www.googleapis.com/auth/gmail.modify', label: 'Organizar etiquetas con tu aprobación' },
    ],
    tools: [
      {
        name: 'gmail.search',
        title: 'Buscar correos',
        description: 'Busca mensajes en Gmail mediante una consulta.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Consulta de búsqueda de Gmail (p. ej. from:ana is:unread)' },
            maxResults: { type: 'integer', minimum: 1, maximum: 25, default: 10 },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      {
        name: 'gmail.read',
        title: 'Leer correo',
        description: 'Lee el contenido completo de un mensaje de Gmail por su identificador.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            messageId: { type: 'string', description: 'Identificador del mensaje en Gmail' },
          },
          required: ['messageId'],
          additionalProperties: false,
        },
      },
      {
        name: 'gmail.draft',
        title: 'Redactar borrador',
        description: 'Crea un borrador en Gmail sin enviarlo.',
        risk: 'draft',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Dirección de correo destinataria' },
            subject: { type: 'string', description: 'Asunto del correo' },
            body: { type: 'string', description: 'Cuerpo en texto plano' },
            threadId: { type: 'string', description: 'Identificador del hilo para responder' },
          },
          required: ['to', 'subject', 'body'],
          additionalProperties: false,
        },
      },
      {
        name: 'gmail.send',
        title: 'Enviar correo',
        description: 'Envía un correo electrónico desde la cuenta conectada del usuario.',
        risk: 'send',
        policy: 'ask',
        inputSchema: {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'Dirección de correo destinataria' },
            subject: { type: 'string', description: 'Asunto del correo' },
            body: { type: 'string', description: 'Cuerpo en texto plano' },
            threadId: { type: 'string', description: 'Identificador del hilo para responder' },
          },
          required: ['to', 'subject', 'body'],
          additionalProperties: false,
        },
      },
      {
        name: 'gmail.label',
        title: 'Etiquetar correo',
        description: 'Añade o retira etiquetas de un mensaje de Gmail.',
        risk: 'modify',
        policy: 'ask',
        inputSchema: {
          type: 'object',
          properties: {
            messageId: { type: 'string', description: 'Identificador del mensaje' },
            addLabelIds: { type: 'array', items: { type: 'string' } },
            removeLabelIds: { type: 'array', items: { type: 'string' } },
          },
          required: ['messageId'],
          additionalProperties: false,
        },
      },
    ],
  },
  google_calendar: {
    provider: 'google_calendar',
    displayName: 'Google Calendar',
    description: 'Consulta tus reuniones. Crear o modificar eventos pide tu aprobación.',
    authKind: 'oauth2',
    scopes: [
      { scope: 'https://www.googleapis.com/auth/calendar.readonly', label: 'Consultar tus calendarios y reuniones' },
      { scope: 'https://www.googleapis.com/auth/calendar.events', label: 'Crear y modificar eventos con tu aprobación' },
    ],
    tools: [
      {
        name: 'calendar.list',
        title: 'Listar reuniones',
        description: 'Consulta eventos del calendario en un rango de fechas.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            timeMin: { type: 'string', description: 'Fecha/hora inicial ISO 8601' },
            timeMax: { type: 'string', description: 'Fecha/hora final ISO 8601' },
            calendarId: { type: 'string', default: 'primary' },
            query: { type: 'string' },
            maxResults: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
          },
          required: ['timeMin', 'timeMax'],
          additionalProperties: false,
        },
      },
      {
        name: 'calendar.create',
        title: 'Crear evento',
        description: 'Crea un evento nuevo en Google Calendar.',
        risk: 'modify',
        policy: 'ask',
        inputSchema: {
          type: 'object',
          properties: {
            summary: { type: 'string', description: 'Título del evento' },
            start: { type: 'string', description: 'Inicio ISO 8601' },
            end: { type: 'string', description: 'Fin ISO 8601' },
            description: { type: 'string' },
            location: { type: 'string' },
            attendees: { type: 'array', items: { type: 'string' } },
            calendarId: { type: 'string', default: 'primary' },
          },
          required: ['summary', 'start', 'end'],
          additionalProperties: false,
        },
      },
      {
        name: 'calendar.update',
        title: 'Modificar evento',
        description: 'Actualiza un evento existente en Google Calendar.',
        risk: 'modify',
        policy: 'ask',
        inputSchema: {
          type: 'object',
          properties: {
            eventId: { type: 'string', description: 'Identificador del evento' },
            summary: { type: 'string' },
            start: { type: 'string' },
            end: { type: 'string' },
            description: { type: 'string' },
            location: { type: 'string' },
            calendarId: { type: 'string', default: 'primary' },
          },
          required: ['eventId'],
          additionalProperties: false,
        },
      },
    ],
  },
  google_drive: {
    provider: 'google_drive',
    displayName: 'Google Drive',
    description: 'Busca y lee tus documentos. Crear documentos nuevos pide tu aprobación.',
    authKind: 'oauth2',
    scopes: [
      { scope: 'https://www.googleapis.com/auth/drive.readonly', label: 'Buscar y leer archivos de Drive' },
      { scope: 'https://www.googleapis.com/auth/drive.file', label: 'Crear documentos nuevos con tu aprobación' },
    ],
    tools: [
      {
        name: 'drive.search',
        title: 'Buscar archivos',
        description: 'Busca archivos en Google Drive por nombre o texto.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Texto o filtro a buscar' },
            mimeType: { type: 'string' },
            maxResults: { type: 'integer', minimum: 1, maximum: 25, default: 10 },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      {
        name: 'drive.read',
        title: 'Leer archivo',
        description: 'Lee metadatos y contenido de texto de un archivo de Google Drive.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            fileId: { type: 'string', description: 'Identificador del archivo en Drive' },
          },
          required: ['fileId'],
          additionalProperties: false,
        },
      },
      {
        name: 'drive.create_doc',
        title: 'Crear documento',
        description: 'Crea un documento nuevo en Google Drive.',
        risk: 'modify',
        policy: 'ask',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Título del documento' },
            content: { type: 'string', description: 'Contenido inicial en texto o Markdown' },
            folderId: { type: 'string' },
          },
          required: ['title', 'content'],
          additionalProperties: false,
        },
      },
    ],
  },
  slack: {
    provider: 'slack',
    displayName: 'Slack',
    description: 'Lee canales y conversaciones. Enviar mensajes pide tu aprobación.',
    authKind: 'oauth2',
    scopes: [
      { scope: 'channels:read', label: 'Listar canales públicos' },
      { scope: 'channels:history', label: 'Leer mensajes de canales' },
      { scope: 'chat:write', label: 'Enviar mensajes con tu aprobación' },
    ],
    tools: [
      {
        name: 'slack.list_channels',
        title: 'Listar canales',
        description: 'Lista canales disponibles en Slack.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
            types: { type: 'string', default: 'public_channel,private_channel' },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'slack.read_channel',
        title: 'Leer canal',
        description: 'Lee los mensajes recientes de un canal de Slack.',
        risk: 'read',
        policy: 'allow',
        inputSchema: {
          type: 'object',
          properties: {
            channelId: { type: 'string', description: 'Identificador del canal de Slack' },
            limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
          },
          required: ['channelId'],
          additionalProperties: false,
        },
      },
      {
        name: 'slack.send',
        title: 'Enviar mensaje en Slack',
        description: 'Publica un mensaje en un canal o hilo de Slack.',
        risk: 'send',
        policy: 'ask',
        inputSchema: {
          type: 'object',
          properties: {
            channelId: { type: 'string', description: 'Identificador del canal de Slack' },
            text: { type: 'string', description: 'Texto del mensaje' },
            threadTs: { type: 'string', description: 'Marca de tiempo del hilo (opcional)' },
          },
          required: ['channelId', 'text'],
          additionalProperties: false,
        },
      },
    ],
  },
}

export function findToolManifest(toolName: string): { provider: ConnectorProvider; tool: ConnectorToolManifest } | undefined {
  for (const provider of connectorProviders) {
    const tool = connectorManifests[provider].tools.find(candidate => candidate.name === toolName)
    if (tool) return { provider, tool }
  }
  return undefined
}

export type PolicyContext = {
  untrustedContent?: boolean
  autoApproveRule?: boolean
}

export type PolicyEvaluation = {
  decision: PolicyDecision
  risk: ToolRisk
  provider: ConnectorProvider
  tool: string
  summary: string
  preview: Record<string, unknown>
}

const externalRisks = new Set<ToolRisk>(['send', 'modify', 'delete'])

function stringField(input: Record<string, unknown>, key: string) {
  const value = input[key]
  return typeof value === 'string' ? value.trim() : ''
}

export function describeToolAction(toolName: string, input: Record<string, unknown>): { summary: string; preview: Record<string, unknown> } {
  switch (toolName) {
    case 'gmail.send': {
      const to = stringField(input, 'to')
      const subject = stringField(input, 'subject')
      const body = stringField(input, 'body')
      return {
        summary: `Enviar correo a ${to || 'destinatario'} con asunto «${subject || 'Sin asunto'}»`,
        preview: { to, subject, body, ...(stringField(input, 'threadId') ? { threadId: stringField(input, 'threadId') } : {}) },
      }
    }
    case 'gmail.label':
      return {
        summary: `Actualizar etiquetas del correo ${stringField(input, 'messageId')}`,
        preview: {
          messageId: stringField(input, 'messageId'),
          addLabelIds: Array.isArray(input.addLabelIds) ? input.addLabelIds : [],
          removeLabelIds: Array.isArray(input.removeLabelIds) ? input.removeLabelIds : [],
        },
      }
    case 'calendar.create':
      return {
        summary: `Crear evento «${stringField(input, 'summary') || 'Sin título'}» (${stringField(input, 'start')})`,
        preview: {
          summary: stringField(input, 'summary'),
          start: stringField(input, 'start'),
          end: stringField(input, 'end'),
          ...(stringField(input, 'location') ? { location: stringField(input, 'location') } : {}),
          ...(Array.isArray(input.attendees) ? { attendees: input.attendees } : {}),
        },
      }
    case 'calendar.update':
      return {
        summary: `Modificar evento ${stringField(input, 'eventId')}${stringField(input, 'summary') ? ` («${stringField(input, 'summary')}»)` : ''}`,
        preview: { ...input },
      }
    case 'drive.create_doc':
      return {
        summary: `Crear documento «${stringField(input, 'title') || 'Sin título'}» en Google Drive`,
        preview: { title: stringField(input, 'title'), contentPreview: stringField(input, 'content').slice(0, 300) },
      }
    case 'slack.send':
      return {
        summary: `Enviar mensaje en Slack al canal ${stringField(input, 'channelId')}`,
        preview: {
          channelId: stringField(input, 'channelId'),
          text: stringField(input, 'text'),
          ...(stringField(input, 'threadTs') ? { threadTs: stringField(input, 'threadTs') } : {}),
        },
      }
    default:
      return { summary: `Ejecutar ${toolName}`, preview: { ...input } }
  }
}

export function evaluateConnectorPolicy(
  toolName: string,
  input: Record<string, unknown>,
  context: PolicyContext = {},
): PolicyEvaluation {
  const found = findToolManifest(toolName)
  if (!found) {
    return {
      decision: 'deny',
      risk: 'delete',
      provider: 'gmail',
      tool: toolName,
      summary: `Herramienta desconocida: ${toolName}`,
      preview: {},
    }
  }
  const { provider, tool } = found
  const { summary, preview } = describeToolAction(tool.name, input)
  // Fixed security invariant (ARQUITECTURA-OBJETIVO §3.3 & F2-03):
  // Any external effect (send, modify, delete) requires approval.
  // Untrusted content can NEVER bypass approval even when an auto-approval rule exists.
  if (externalRisks.has(tool.risk) || tool.policy === 'ask') {
    const decision: PolicyDecision = context.autoApproveRule && !context.untrustedContent ? 'allow' : 'ask'
    return { decision, risk: tool.risk, provider, tool: tool.name, summary, preview }
  }
  return { decision: 'allow', risk: tool.risk, provider, tool: tool.name, summary, preview }
}
