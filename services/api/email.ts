import { randomUUID } from 'node:crypto'
import { GoogleAuth, JWT, OAuth2Client } from 'google-auth-library'
import { z } from 'zod'

export type Email = { to: string; subject: string; body: string }
export interface EmailProvider { send(email: Email): Promise<'sent' | 'dry-run'> }

export class LogEmail implements EmailProvider {
  async send(_email: Email) {
    console.info(JSON.stringify({ event: 'nexo.email.dry_run' }))
    return 'dry-run' as const
  }
}

export class GmailEmail implements EmailProvider {
  private credentials: (url: string, raw: string) => Promise<unknown>
  constructor(credentials: Pick<OAuth2Client, 'request'>) {
    this.credentials = (url, raw) => credentials.request({ method: 'POST', url, retry: false, timeout: 10000, data: { raw } })
  }
  async send({ to, subject, body }: Email) {
    if (/[\r\n]/.test(to) || !/^[^<>\s@,;]+@[^<>\s@,;]+$/.test(to)) throw new Error('Destinatario no válido')
    const encodedSubject = Buffer.from(subject).toString('base64')
    const content = [
      'To: ' + to, 'Subject: =?UTF-8?B?' + encodedSubject + '?=',
      'Message-ID: <' + randomUUID() + '@nexo.invalid>', 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
      Buffer.from(body).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '',
    ].join('\r\n')
    await this.credentials('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', Buffer.from(content).toString('base64url'))
    return 'sent' as const
  }
}

const sender = z.discriminatedUnion('type', [
  z.object({ type: z.literal('oauth'), client_id: z.string().min(1), client_secret: z.string().min(1), refresh_token: z.string().min(1) }),
  z.object({ type: z.literal('workspace'), client_email: z.email(), private_key: z.string().min(1), subject: z.email() }),
])

export class ProjectEmail implements EmailProvider {
  private auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  private secret?: string
  private fallback = new LogEmail()
  constructor(secret?: string) { this.secret = secret }
  /** Cliente autorizado del remitente de Nexo, o nada si no está configurado. */
  async sender(): Promise<Pick<OAuth2Client, 'request'> | undefined> {
    if (!this.secret) return undefined
    const client = await this.auth.getClient()
    let data: { payload: { data: string } }
    try {
      const response = await client.request<typeof data>({
        url: 'https://secretmanager.googleapis.com/v1/' + this.secret + '/versions/latest:access', timeout: 8000,
      })
      data = response.data
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 404) return undefined
      throw error
    }
    const credentials = sender.parse(JSON.parse(Buffer.from(data.payload.data, 'base64').toString('utf8')))
    if (credentials.type === 'workspace') return new JWT({ email: credentials.client_email, key: credentials.private_key,
      subject: credentials.subject, scopes: ['https://www.googleapis.com/auth/gmail.send'] })
    const oauth = new OAuth2Client(credentials.client_id, credentials.client_secret)
    oauth.setCredentials({ refresh_token: credentials.refresh_token })
    return oauth
  }
  async send(email: Email) {
    const client = await this.sender()
    return client ? new GmailEmail(client).send(email) : this.fallback.send(email)
  }
}
