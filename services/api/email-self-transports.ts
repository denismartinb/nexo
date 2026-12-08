// P16 · Por dónde sale el email propio. En orden:
//   1. Remitente de Nexo (`NEXO_EMAIL_SECRET`: Workspace o OAuth de una cuenta remitente). Es el camino del dominio
//      propio con firma (SPF, DKIM, DMARC) cuando Denis lo indique (pregunta 29).
//   2. Sin remitente: el Gmail que el usuario conectó, enviándose a sí mismo (valor por defecto de la pregunta 29).
// Ninguno usa la herramienta `gmail.send` del agente: esa exige OK y enseña lo que se envía; aquí el contenido y el
// destinatario los compone el servidor.
import type { OAuth2Client } from 'google-auth-library'
import type { ConnectorService } from './connectors/connector-service.ts'
import type { ProjectEmail } from './email.ts'
import { TransientEmailError, type SelfEmailTransport } from './email-self.ts'

const SEND = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
const statusOf = (error: unknown) => {
  const e = error as { status?: number; response?: { status?: number }; code?: unknown } | undefined
  return e?.response?.status ?? e?.status ?? (typeof e?.code === 'number' ? e.code : undefined)
}
const transient = (status: number | undefined) => status === undefined || status === 429 || status >= 500

export class ProjectSenderTransport implements SelfEmailTransport {
  readonly name = 'nexo'
  private readonly project: Pick<ProjectEmail, 'sender'>
  private client?: Promise<Pick<OAuth2Client, 'request'> | undefined>
  constructor(project: Pick<ProjectEmail, 'sender'>) { this.project = project }
  private sender() { return this.client ??= this.project.sender().catch(error => { this.client = undefined; throw error }) }
  async available() { return !!await this.sender() }
  async send(_uid: string, raw: string) {
    const client = await this.sender()
    if (!client) throw new Error('Remitente de Nexo no configurado.')
    try {
      const response = await client.request<{ id?: string }>({ method: 'POST', url: SEND, data: { raw }, retry: false, timeout: 15_000 })
      return { id: response.data?.id }
    } catch (error) {
      if (transient(statusOf(error))) throw new TransientEmailError('El proveedor de correo no respondió.')
      throw new Error('El proveedor de correo rechazó el envío (' + statusOf(error) + ').')
    }
  }
}

export class ConnectedGmailTransport implements SelfEmailTransport {
  readonly name = 'gmail'
  private readonly connectors: Pick<ConnectorService, 'isConnected' | 'authorizeMissionTool' | 'resolveValidAccessToken'>
  private readonly fetchFn: typeof fetch
  constructor(connectors: Pick<ConnectorService, 'isConnected' | 'authorizeMissionTool' | 'resolveValidAccessToken'>, fetchFn: typeof fetch = fetch) {
    this.connectors = connectors
    this.fetchFn = fetchFn
  }
  async available(uid: string) {
    if (!await this.connectors.isConnected(uid, 'gmail')) return false
    // Conectado con permiso de envío (el mismo que exige gmail.send).
    await this.connectors.authorizeMissionTool(uid, 'gmail.send')
    return true
  }
  async send(uid: string, raw: string) {
    const { accessToken, mode } = await this.connectors.resolveValidAccessToken(uid, 'gmail')
    // Dobles de prueba: nada sale de verdad.
    if (mode === 'double') return { id: 'double-' + raw.length }
    let response: Response
    try {
      response = await this.fetchFn(SEND, { method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw }), signal: AbortSignal.timeout(15_000) })
    } catch { throw new TransientEmailError('Gmail no respondió.') }
    if (transient(response.status)) { await response.body?.cancel(); throw new TransientEmailError('Gmail no respondió (' + response.status + ').') }
    if (!response.ok) { await response.body?.cancel(); throw new Error('Gmail rechazó el envío (' + response.status + ').') }
    const data = await response.json().catch(() => ({})) as { id?: string }
    return { id: data.id }
  }
}
