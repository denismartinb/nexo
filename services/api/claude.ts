import { Firestore } from '@google-cloud/firestore'
import { request } from 'node:https'
import { createInterface } from 'node:readline'
import { GoogleAuth, type IdTokenClient } from 'google-auth-library'
import { z } from 'zod'
import { event, OutputLimit, Problem, type Mission } from './mission.ts'
import { PromptModel, type Vertex } from './model.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'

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
  private root?: string
  constructor(url?: string, audience?: string, allow = false, root?: string) {
    if (url && new URL(url).protocol !== 'https:') throw new Error('El worker requiere HTTPS.')
    this.url = url
    this.audience = audience
    this.allow = allow
    this.root = root
  }
  private async request(path: string, data?: unknown, progress?: (text: string) => void, cancel?: AbortSignal) {
    if (!this.url || !this.audience) throw new Problem(503, 'Worker Claude no configurado.')
    const deadline = AbortSignal.timeout(path === '/model' ? 325_000 : 34_000)
    const signal = cancel ? AbortSignal.any([deadline, cancel]) : deadline
    this.auth ??= new GoogleAuth().getIdTokenClient(this.audience)
    const client = await this.auth.catch(error => { this.auth = undefined; throw error })
    const token = (await client.getRequestHeaders()).get('authorization')
    if (!token) throw new Problem(503, 'Identidad del worker no disponible.')
    let result: { status: number; text: string }
    try {
      result = await new Promise((resolve, reject) => {
        const body = data === undefined ? undefined : Buffer.from(JSON.stringify(data))
        const call = request(new URL(path, this.url), { signal, ca: this.root, method: body ? 'POST' : 'GET',
          headers: { Authorization: token, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}),
            ...(path === '/model' ? { Accept: 'application/x-ndjson', 'X-Nexo-Preview': progress ? '1' : '0' } : {}) },
        }, response => {
          if (response.headers['content-type'] === 'application/x-ndjson') {
            void readClaudeStream(response, progress).then(resolve, reject)
            return
          }
          const chunks: Buffer[] = []
          let size = 0
          response.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > 96_000) response.destroy(new Error('Respuesta demasiado grande.'))
            else chunks.push(chunk)
          })
          response.on('error', reject)
          response.on('end', () => resolve({ status: response.statusCode ?? 502, text: Buffer.concat(chunks).toString('utf8') }))
        })
        call.on('error', reject)
        call.end(body)
      })
    } catch (error) {
      if (error instanceof Problem) throw error
      if (deadline.aborted) throw new Problem(504, claudeFailure(504))
      throw new Problem(503, 'Worker Claude no disponible.')
    }
    if (path === '/model' && result.status === 422) throw new OutputLimit()
    if (result.status < 200 || result.status >= 300) throw new Problem(result.status, claudeFailure(result.status))
    return JSON.parse(result.text)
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
    const data = z.object({ attempt: z.uuid(), code: z.string().regex(/^[A-Za-z0-9._~#%/+=-]{6,2048}$/) }).strict().safeParse(code)
    if (!data.success) throw new Problem(400, 'Código no válido.')
    await this.request('/session/code', data.data)
  }
  async ask(instruction: string, input: unknown, json: boolean, progress?: (text: string) => void, search = false, cancel?: AbortSignal) {
    if (!this.allow) throw new Problem(403, 'Claude Pro no está habilitado.')
    return z.object({ text: z.string().min(1).max(18_000) }).parse(await this.request('/model', { instruction, input, json, search }, progress, cancel)).text
  }
}

export async function readClaudeStream(input: NodeJS.ReadableStream, progress?: (text: string) => void) {
  let size = 0
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    size += Buffer.byteLength(line)
    if (size > 250_000) break
    const frame = JSON.parse(line)
    if (frame.type === 'delta' && typeof frame.text === 'string') progress?.(frame.text)
    if (frame.type === 'result' && typeof frame.text === 'string') return { status: 200, text: JSON.stringify({ text: frame.text }) }
    if (frame.type === 'error' && [400, 409, 422, 429, 502, 503, 504].includes(frame.status)) return { status: frame.status as number, text: '' }
  }
  throw new Problem(502, 'Claude cerró la respuesta antes de terminar.')
}

export function claudeFailure(status: number) {
  if (status === 429) return 'Cuota Claude agotada.'
  if (status === 504) return 'Claude superó el tiempo de respuesta.'
  if (status === 413) return 'La solicitud supera el tamaño admitido por Claude.'
  if (status === 502) return 'Claude no pudo producir una respuesta válida.'
  if (status === 409) return 'Claude no está disponible. Comprueba la conexión en Ajustes.'
  return 'Worker Claude no disponible.'
}

const reservationCents = 10
export class FallbackBudget {
  private db: Firestore
  private monthlyCents: number
  constructor(project: string, monthlyCents: number) {
    this.db = new Firestore({ projectId: project, databaseId: firestoreDatabaseId() })
    this.monthlyCents = Number.isSafeInteger(monthlyCents) && monthlyCents > 0 ? monthlyCents : 0
  }
  async reserve(id: string, limit: number, onWarning?: () => void) {
    if (limit < reservationCents || this.monthlyCents < reservationCents) return false
    const ledger = this.db.collection(firestoreCollectionName('claudeFallback'))
    const mission = ledger.doc(id)
    const monthly = ledger.doc('month-' + new Date().toISOString().slice(0, 7))
    const reservation = await this.db.runTransaction(async tx => {
      const docs = await tx.getAll(mission, monthly)
      const caps = [limit, this.monthlyCents]
      const next = docs.map(doc => (doc.get('cents') ?? 0) + reservationCents)
      if (next.some((value, index) => value > caps[index])) return null
      docs.forEach((doc, index) => tx.set(doc.ref, { cents: next[index] }))
      return { warning: next[0] - reservationCents < limit * 0.8 && next[0] >= limit * 0.8 }
    })
    if (reservation?.warning) onWarning?.()
    return reservation !== null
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
      return limit ? budget.reserve(mission.id, limit, () => event(mission, 'budget.warning')) : Promise.resolve(false)
    }
  }
  protected async ask(instruction: string, input: unknown, json = false, progress?: (text: string) => void, signal?: AbortSignal, responseSchema?: Record<string, unknown>) {
    try { return await this.askClaude(instruction, responseSchema ? { input, responseSchema } : input, json, progress, false, signal) }
    catch (error) {
      if (!(error instanceof Problem) || ![409, 429, 503].includes(error.status)) throw error
      if (Buffer.byteLength(JSON.stringify({ instruction, input })) <= 48_000 && await this.reserve()) {
        return this.askVertex(instruction, input, json, undefined, signal, responseSchema)
      }
      throw error
    }
  }
}

export class CodeSubscriptionModel extends PromptModel {
  private claude: Pick<ClaudeWorker, 'ask'>
  private gemini: Pick<Vertex, 'ask'>
  private mission: Mission
  constructor(claude: Pick<ClaudeWorker, 'ask'>, gemini: Pick<Vertex, 'ask'>, mission: Mission) {
    super()
    this.claude = claude
    this.gemini = gemini
    this.mission = mission
  }
  protected async ask(instruction: string, input: unknown, json = false, progress?: (text: string) => void, signal?: AbortSignal, responseSchema?: Record<string, unknown>) {
    try {
      const text = await this.claude.ask(instruction, responseSchema ? { input, responseSchema } : input, json, progress, false, signal)
      event(this.mission, 'step.model', 'build: Claude Pro')
      return text
    } catch (error) {
      if (!(error instanceof Problem) || error.status !== 429) throw error
      event(this.mission, 'step.model_fallback', 'build: Claude Pro → Gemini 2.5 Pro (cuota)')
      try {
        const text = await this.gemini.ask(instruction, input, json, undefined, signal, responseSchema)
        event(this.mission, 'step.model', 'build: Gemini 2.5 Pro')
        return text
      } catch (error) {
        if (error instanceof OutputLimit) throw error
        if (typeof error === 'object' && error && 'status' in error && error.status === 429)
          throw new Problem(429, 'Cuota agotada en Claude Pro y Gemini 2.5 Pro.')
        throw new Problem(502, 'Gemini 2.5 Pro no completó el respaldo de código.')
      }
    }
  }
}
