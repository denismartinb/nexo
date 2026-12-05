import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth, type IdTokenClient } from 'google-auth-library'
import { z } from 'zod'
import { Problem, type Mission } from './mission.ts'
import { PromptModel, type Vertex } from './model.ts'

export const execution = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('gemini') }).strict(),
  z.object({ provider: z.literal('claude'), fallbackCents: z.number().int().min(10).max(10000).optional() }).strict(),
])
const state = z.object({ state: z.enum(['disconnected', 'connecting', 'connected', 'expired', 'quota_exhausted']),
  attempt: z.uuid().optional(), expiresAt: z.number().optional(), url: z.string().optional(), canSubmit: z.boolean().optional() })

export class ClaudeWorker {
  private url?: string
  private audience?: string
  private auth?: Promise<IdTokenClient>
  private allow: boolean
  constructor(url?: string, audience?: string, allow = false) {
    if (url && new URL(url).protocol !== 'https:') throw new Error('El worker requiere HTTPS.')
    this.url = url
    this.audience = audience
    this.allow = allow
  }
  private async request(path: string, data?: unknown) {
    if (!this.url || !this.audience) throw new Problem(503, 'Worker Claude no configurado.')
    const signal = AbortSignal.timeout(34_000)
    this.auth ??= new GoogleAuth().getIdTokenClient(this.audience)
    const client = await this.auth.catch(error => { this.auth = undefined; throw error })
    const token = (await client.getRequestHeaders()).get('authorization')
    if (!token) throw new Problem(503, 'Identidad del worker no disponible.')
    let result
    try {
      result = await fetch(new URL(path, this.url), { signal, redirect: 'error', headers: {
        Authorization: token, ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      }, ...(data === undefined ? {} : { method: 'POST', body: JSON.stringify(data) }) })
    } catch { throw new Problem(503, 'Worker Claude no disponible.') }
    if (!result.ok) throw new Problem(result.status, result.status === 429 ? 'Cuota Claude agotada.' : 'Worker Claude no disponible.')
    return result.json()
  }
  private parse(response: unknown) {
    const result = state.parse(response)
    if (result.url) {
      const url = new URL(result.url)
      if (url.origin !== 'https://claude.ai' || url.pathname !== '/oauth/authorize' || url.username || url.password) throw new Problem(502, 'URL de autorización no válida.')
    }
    return { ...result, canSubmit: !!(this.allow && result.canSubmit), available: true }
  }
  async status() {
    if (!this.url) return { state: 'disconnected', canSubmit: false, available: false }
    return this.parse(await this.request('/session'))
  }
  async start() { return this.parse(await this.request('/session/start', {})) }
  async disconnect() { return this.parse(await this.request('/session/disconnect', {})) }
  async submit(code: unknown) {
    if (!this.allow) throw new Problem(403, 'No se ha habilitado el uso de códigos reales.')
    const data = z.object({ attempt: z.uuid(), code: z.string().min(6).max(2048) }).strict().parse(code)
    await this.request('/session/code', data)
  }
  async ask(instruction: string, input: unknown, json: boolean) {
    if (!this.allow) throw new Problem(403, 'Claude Pro no está habilitado.')
    return z.object({ text: z.string().min(1).max(18_000) }).parse(await this.request('/model', { instruction, input, json })).text
  }
}

const reservationCents = 10
export class FallbackBudget {
  private db: Firestore
  private monthlyCents: number
  constructor(project: string, monthlyCents: number) {
    this.db = new Firestore({ projectId: project, databaseId: 'nexo' })
    this.monthlyCents = Number.isSafeInteger(monthlyCents) && monthlyCents > 0 ? monthlyCents : 0
  }
  async reserve(id: string, limit: number) {
    if (limit < reservationCents || this.monthlyCents < reservationCents) return false
    const ledger = this.db.collection('nexo_claude_fallback_v1')
    const mission = ledger.doc(id)
    const monthly = ledger.doc('month-' + new Date().toISOString().slice(0, 7))
    return this.db.runTransaction(async tx => {
      const docs = await tx.getAll(mission, monthly)
      const caps = [limit, this.monthlyCents]
      const next = docs.map(doc => (doc.get('cents') ?? 0) + reservationCents)
      if (next.some((value, index) => value > caps[index])) return false
      docs.forEach((doc, index) => tx.set(doc.ref, { cents: next[index] }))
      return true
    })
  }
}

export class SubscriptionModel extends PromptModel {
  private askClaude
  private askVertex
  private reserve
  constructor(claude: Pick<ClaudeWorker, 'ask'>, vertex: Pick<Vertex, 'ask'>, budget: Pick<FallbackBudget, 'reserve'>, mission: Mission) {
    super()
    this.askClaude = claude.ask.bind(claude)
    this.askVertex = vertex.ask.bind(vertex)
    this.reserve = () => {
      const limit = mission.execution?.provider === 'claude' && mission.execution.fallbackCents
      return limit ? budget.reserve(mission.id, limit) : Promise.resolve(false)
    }
  }
  protected async ask(instruction: string, input: unknown, json = false) {
    try { return await this.askClaude(instruction, input, json) }
    catch (error) {
      if (!(error instanceof Problem) || ![409, 429, 503].includes(error.status)) throw error
      if (Buffer.byteLength(JSON.stringify({ instruction, input })) <= 48_000 && await this.reserve()) {
        return this.askVertex(instruction, input, json)
      }
      throw error
    }
  }
}
