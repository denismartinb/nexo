import { z } from 'zod'
import { BrowserLoginNeeded, BrowserWaiting, browserUrl, type BrowserView, type BrowserWorker } from './browser.ts'
import { resolveBrowserRedirects } from './browser-redirect.ts'
import { Problem } from './mission.ts'

const frame = z.object({
  id: z.string(), revision: z.number().int().positive(), url: z.string(), title: z.string(), expiresAt: z.number(),
  phase: z.enum(['agent', 'manual', 'approval', 'finished']), tree: z.string().max(10_000).optional(),
  jpeg: z.base64().max(600_000).optional(),
  approval: z.object({ id: z.uuid(), target: z.string(), fields: z.array(z.object({ name: z.string() })) }).optional(),
})
type FullFrame = z.infer<typeof frame>
const ready = z.object({ ok: z.literal(true) })
const normalize = (label: string) => label.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const password = /^(?:textbox|searchbox) (?:contrasena|password|clave de acceso)\b/
const signIn = /^(?:link|button) (?:identificate|iniciar sesion|acceder a mi cuenta|mi movistar|sign in|log in) \[ref=(\d+)\]$/
const unavailable = 'He abierto la página, pero no he encontrado el formulario de acceso. No he enviado ningún dato.'

export class FullBrowserLogin {
  private readonly transport: Pick<BrowserWorker, 'available' | 'call' | 'delegate'>
  private readonly resolve: typeof resolveBrowserRedirects
  constructor(transport: Pick<BrowserWorker, 'available' | 'call' | 'delegate'>, resolve = resolveBrowserRedirects) {
    this.transport = transport
    this.resolve = resolve
  }
  get configured() { return this.transport.available }

  async available() {
    if (!this.configured) return false
    try { return ready.safeParse(await this.transport.call('/health', undefined, 2_000)).success }
    catch { return false }
  }

  private async operation(id: string, endpoint: 'open' | 'status' | 'agent' | 'control', data?: object) {
    const result = frame.parse(await this.transport.call('/operations/' + id + '/' + endpoint, data))
    if (result.id !== id) throw new Problem(502, 'El operador devolvió una sesión distinta.')
    return result
  }

  async snapshot(id: string) { return this.publicFrame(await this.operation(id, 'status')) }

  async decide(id: string, action: { kind: 'decision'; id: string; choice: 'approve' | 'reject'; revision: number }) {
    const current = await this.operation(id, 'status')
    if (current.phase !== 'approval' || current.revision !== action.revision || current.approval?.id !== action.id)
      throw new Problem(409, 'La aprobación ya no está pendiente.')
    const result = await this.operation(id, 'control', { action, delegation: this.transport.delegate(id, action) })
    if (action.choice === 'reject' && result.phase === 'agent') {
      return this.publicFrame(await this.operation(id, 'agent', { kind: 'close', revision: result.revision, summary: unavailable }))
    }
    return this.publicFrame(result)
  }

  private publicFrame({ id, revision, phase, expiresAt, url, title, jpeg, approval }: FullFrame): BrowserView | undefined {
    if (!browserUrl.safeParse(url).success) return
    return { id, revision, phase, expiresAt, url, title, jpeg, loginOnly: true, text: '', fields: [], forms: [],
      ...(approval ? { approval: { id: approval.id, target: approval.target, fields: approval.fields.map(field => field.name), risks: [] } } : {}) }
  }

  async open(id: string, uid: string, url: string, signal?: AbortSignal) {
    const finalUrl = await this.resolve(url, signal)
    signal?.throwIfAborted()
    let current: FullFrame
    try { current = await this.operation(id, 'open', { uid, url: finalUrl }) }
    catch (error) {
      if (error instanceof Problem && error.status === 425) throw new BrowserWaiting()
      throw error
    }
    if (current.phase === 'finished') return unavailable
    if (current.phase !== 'agent' || current.tree === undefined) throw new BrowserWaiting()
    const lines = current.tree.split('\n').map(normalize)
    if (lines.some(line => password.test(line))) throw new BrowserLoginNeeded()
    const login = lines.map(line => signIn.exec(line)).filter(match => match !== null)
    if (login.length !== 1) return unavailable
    signal?.throwIfAborted()
    try { await this.operation(id, 'agent', { kind: 'click', ref: Number(login[0][1]), revision: current.revision }) }
    catch (error) { if (!(error instanceof Problem) || error.status !== 409) throw error }
    throw new BrowserWaiting()
  }
}
