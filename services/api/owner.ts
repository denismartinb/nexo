import { OAuth2Client } from 'google-auth-library'
import { Problem } from './mission.ts'

export const ownerEmail = 'denis.martinbarroso@telefonica.com'
const issuer = 'https://cloud.google.com/iap'
type Claims = { email?: string; sub?: string } | undefined

export class Owner {
  private audience?: string
  private client = new OAuth2Client()
  private verify: (assertion: string, audience: string) => Promise<Claims>
  constructor(audience?: string, verify?: (assertion: string, audience: string) => Promise<Claims>) {
    this.audience = audience
    this.verify = verify ?? (async (assertion, aud) => {
      const { pubkeys } = await this.client.getIapPublicKeys()
      return (await this.client.verifySignedJwtWithCertsAsync(assertion, pubkeys, aud, [issuer], 600)).getPayload()
    })
  }
  async require(assertion?: string) {
    if (this.audience && assertion && assertion.length <= 4096) {
      try {
        const claims = await this.verify(assertion, this.audience)
        if (claims?.email === ownerEmail && claims.sub) return
      } catch {}
    }
    throw new Problem(403, 'Se requiere la identidad verificada del titular.')
  }
}
