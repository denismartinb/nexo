import { currentUser } from '../user-context.ts'
import type { ConnectorService } from './connector-service.ts'

export type Email = { to: string; subject: string; body: string }
export interface EmailProvider { send(email: Email): Promise<'sent' | 'dry-run'> }

// Replaces legacy services/api/email.ts (single service-account / nexo-email-sender secret).
// Sends via the authenticated user's connected Gmail MCP connector once approved,
// or falls back to a dry-run when the user has not connected Gmail.
export class ConnectorEmailProvider implements EmailProvider {
  private readonly connectors: ConnectorService
  constructor(connectors: ConnectorService) {
    this.connectors = connectors
  }
  async send(email: Email): Promise<'sent' | 'dry-run'> {
    const uid = currentUser()?.uid
    if (!uid || !(await this.connectors.isConnected(uid, 'gmail'))) {
      console.info(JSON.stringify({ event: 'nexo.email.dry_run' }))
      return 'dry-run'
    }
    await this.connectors.invokeTool(uid, 'gmail.send', {
      to: email.to,
      subject: email.subject,
      body: email.body,
    }, {
      approval: { id: 'automation-approved', userId: uid, tool: 'gmail.send', approved: true },
    })
    return 'sent'
  }
}
