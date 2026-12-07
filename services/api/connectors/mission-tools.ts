import { bindConnectorApproval } from '../runner-approvals.ts'
import { Problem, type ConnectorCall } from '../mission.ts'
import { connectorManifests, evaluateConnectorPolicy, findToolManifest } from './manifest.ts'

export type ConnectorPlanTool = { name: string; description: string; inputSchema: Record<string, unknown>; annotations: { readOnlyHint: boolean } }

export const gmailIndexTool: ConnectorPlanTool = {
  name: 'gmail.important_index',
  description: 'Primera opción para «qué correos importantes tengo»: consulta el índice reciente y su fecha de sincronización. No lo uses para otras búsquedas de correo.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
}

export function connectorAction(call: ConnectorCall) {
  if (call.name === gmailIndexTool.name) return
  const evaluation = evaluateConnectorPolicy(call.name, call.input, { untrustedContent: true })
  if (evaluation.decision === 'deny') throw new Problem(403, 'Herramienta de conector no disponible.')
  if (evaluation.risk === 'read' && evaluation.decision === 'allow') return
  return bindConnectorApproval(call.name, call.input)
}

const destinations = /(?:^|\.)(?:gmail\.com|mail\.google\.com|calendar\.google\.com|drive\.google\.com|docs\.google\.com|slack\.com)$/i
export const isConnectorHost = (host: string) => destinations.test(host)
export function wantsConnector(goal: string) {
  return /\b(?:gmail|correos?|buz[oó]n|emails?|inbox|calendario|agenda|reuniones|google\s+(?:calendar|drive|docs)|drive|slack)\b/i.test(goal)
}

const google = (name: string) => 'https://www.googleapis.com/auth/' + name
const gmailRead = [google('gmail.readonly'), google('gmail.modify'), 'https://mail.google.com/']
const gmailCompose = [google('gmail.compose'), google('gmail.modify'), 'https://mail.google.com/']
const calendarRead = ['calendar.readonly', 'calendar.events.readonly', 'calendar.events', 'calendar'].map(google)
const calendarWrite = ['calendar.events', 'calendar'].map(google)
const driveRead = ['drive.readonly', 'drive'].map(google)
const toolScopes: Record<string, string[]> = {
  'gmail.search': gmailRead,
  'gmail.read': gmailRead,
  'gmail.draft': gmailCompose,
  'gmail.send': [google('gmail.send'), ...gmailCompose],
  'gmail.label': [google('gmail.modify'), 'https://mail.google.com/'],
  'calendar.list': calendarRead,
  'calendar.create': calendarWrite,
  'calendar.update': calendarWrite,
  'drive.search': driveRead,
  'drive.read': driveRead,
  'drive.create_doc': ['drive.file', 'drive'].map(google),
  'slack.list_channels': ['channels:read', 'groups:read', 'im:read', 'mpim:read'],
  'slack.read_channel': ['channels:history', 'groups:history', 'im:history', 'mpim:history'],
  'slack.send': ['chat:write'],
}

export function checkConnectorScope(name: string, scopes: readonly string[]) {
  const provider = findToolManifest(name)?.provider
  if (!provider) throw new Problem(404, 'Herramienta de conector desconocida.')
  if (!toolScopes[name]?.some(scope => scopes.includes(scope))) {
    throw new Problem(403, `Falta permiso para esta acción. Vuelve a conectar ${connectorManifests[provider].displayName} en Ajustes.`)
  }
}
