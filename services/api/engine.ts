import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { BrowserWaiting } from './browser.ts'
import { claudeFailure } from './claude.ts'
import { checkedPlan, dependencies, event, latest, needsDecision, nodeSchema, Problem, settle, terminal } from './mission.ts'
import type { Mission, Node } from './mission.ts'
import { instantiate } from './recipes.ts'
import type { Store } from './store.ts'
import type { Model } from './model.ts'

const revision = z.object({
  reason: z.string().trim().min(1).max(500),
  node: z.object({
    title: nodeSchema.shape.title,
    instruction: nodeSchema.shape.instruction,
    tool: z.enum(['draft', 'review', 'research']),
    risks: nodeSchema.shape.risks,
  }),
})
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const fail = { state: 'failed', output: 'No se pudo completar el paso.' } as const
const temporaryClaude = (m: Mission, error: unknown) => m.execution?.provider === 'claude' &&
  error instanceof Problem && [409, 429, 503].includes(error.status)

function stepInputs(m: Mission, node: Node, limit: number) {
  const nodes = new Map(latest(m)!.nodes.map(step => [step.id, step]))
  const visited = new Set<string>()
  function visit(id: string) {
    if (visited.has(id)) return
    for (const predecessor of nodes.get(id)!.dependsOn) visit(predecessor)
    visited.add(id)
  }
  for (const id of node.dependsOn) visit(id)
  return [...visited].flatMap(id => m.steps[id].output ? [m.steps[id].output!.slice(0, limit)] : [])
}

export class Engine {
  private store: Store
  private selectModel: (m: Mission) => Model
  private clock: () => number
  private visit?: (m: Mission) => Promise<string>
  constructor(store: Store, model: Model | ((m: Mission) => Model), clock = Date.now, visit?: (m: Mission) => Promise<string>) {
    this.store = store
    this.selectModel = typeof model === 'function' ? model : () => model
    this.clock = clock
    this.visit = visit
  }

  async create(key: string, input: { goal: string; recipe?: string; params?: Record<string, string>; execution?: Mission['execution']; browserUrl?: string }) {
    const id = hash(key)
    const signature = hash(JSON.stringify([input.goal, input.recipe, Object.entries(input.params ?? {}).sort(), ...(input.execution ? [input.execution] : []),
      ...(input.browserUrl ? [input.browserUrl] : [])]))
    let recipe: Node[] | undefined
    if (input.recipe) {
      try { recipe = instantiate(input.recipe, input.params ?? {}) }
      catch { throw new Problem(400, 'Receta o parámetros no válidos.') }
    }
    return this.store.change(id, current => {
      if (current) {
        if (current.requestHash !== signature) throw new Problem(409, 'La clave ya se usó para otra misión.')
        return { value: current }
      }
      const now = this.clock()
      const m: Mission = {
        id, goal: input.goal, requestHash: signature, ...(input.recipe ? { recipe: input.recipe } : {}),
        ...(input.execution ? { execution: input.execution } : {}),
        ...(input.browserUrl ? { browserUrl: input.browserUrl } : {}),
        state: 'queued', createdAt: now, nextRunAt: now, attempts: 0, plan: [], steps: {},
        decisions: [], chat: [{ role: 'user', text: input.goal }], events: [],
      }
      event(m, 'mission.requested')
      if (recipe) this.publish(m, recipe, 'Receta ' + input.recipe)
      if (input.browserUrl) this.publish(m, [{ id: 'browser', title: 'Operar el navegador', instruction: input.goal.slice(0, 650),
        tool: 'browser', dependsOn: [], risks: [] }], 'Solicitud explícita de navegador')
      return { value: m, mission: m }
    })
  }

  private publish(m: Mission, nodes: Node[], reason: string) {
    const version = m.plan.length + 1
    m.plan.push({ version, reason, nodes })
    for (const node of nodes) if (!Object.hasOwn(m.steps, node.id)) m.steps[node.id] = { state: 'queued' }
    event(m, version === 1 ? 'plan.created' : 'plan.revised', reason)
  }

  async tick() {
    const ids = await this.store.due(this.clock())
    for (let i = 0; i < ids.length; i += 2) {
      await Promise.all(ids.slice(i, i + 2).map(id => this.work(id)))
    }
  }

  async work(id: string) {
    const owner = randomUUID()
    const claimed = await this.store.change<Mission | undefined>(id, m => {
      const now = this.clock()
      if (!m || m.nextRunAt === null || m.nextRunAt > now || (m.lease && m.lease.until > now)) return { value: undefined }
      if (++m.attempts > 3) {
        m.state = 'failed'; m.nextRunAt = null; delete m.lease
        for (const decision of m.decisions) if (!decision.choice) decision.choice = 'reject'
        event(m, 'mission.failed', 'Se agotaron los intentos de recuperación.')
        return { value: undefined, mission: m }
      }
      m.lease = { id: owner, until: now + 120_000 }
      m.nextRunAt = m.lease.until
      return { value: m, mission: m }
    })
    if (!claimed) return
    const m = claimed
    const model = this.selectModel(m)
    const now = this.clock()
    const eventCount = m.events.length
    let postponed = false
    if (!latest(m)) {
      try {
        const nodes = checkedPlan(await model.plan(m.goal))
        if (nodes.some(node => node.tool === 'browser')) throw new Error('El navegador requiere una solicitud explícita.')
        this.publish(m, nodes, 'Plan inicial')
      }
      catch (error) {
        await this.finish(m, owner, eventCount, true, temporaryClaude(m, error))
        return
      }
    } else {
      for (const d of m.decisions.filter(d => !d.choice && d.expiresAt <= now)) {
        d.choice = 'reject'
        m.steps[d.stepId] = { state: 'rejected' }
        event(m, 'decision.expired', d.stepId)
      }
      const ready = latest(m)!.nodes.filter(node => m.steps[node.id].state === 'queued' && dependencies(m, node)).slice(0, 3)
      await Promise.all(ready.map(async node => {
        if (needsDecision(node) && !m.decisions.some(d => d.stepId === node.id && d.choice === 'approve')) {
          m.steps[node.id] = { state: 'waiting' }
          m.decisions.push({ id: `${m.id}.${node.id}`, stepId: node.id, version: latest(m)!.version, expiresAt: now + 86_400_000 })
          event(m, 'decision.requested', node.id)
          return
        }
        const retries = m.steps[node.id].retries ?? 0
        const inputs = stepInputs(m, node, retries ? 800 : 1500)
        try {
          if (node.tool === 'expand') {
            const { reason, node: extra } = revision.parse(await model.expand(m.goal, node, inputs))
            const extraId = 'step-' + randomUUID()
            const nodes = latest(m)!.nodes.map(n => n.dependsOn.includes(node.id) ? { ...n, dependsOn: [...n.dependsOn, extraId] } : n)
            this.publish(m, checkedPlan([...nodes, { ...extra, id: extraId, dependsOn: [node.id] }]), reason)
            m.steps[node.id] = { state: 'done', output: reason }
          } else {
            const output = node.tool === 'authorize'
              ? 'Aprobado. No se ha ejecutado ninguna acción externa.'
              : node.tool === 'browser'
                ? await (m.browserUrl && this.visit ? this.visit(m) : Promise.reject(new Error('Navegador no configurado.')))
                : (await model.run(m.goal, node, inputs)).slice(0, 6500)
            m.steps[node.id] = { state: 'done', output }
          }
          event(m, 'step.completed', node.id)
        } catch (error) {
          if (temporaryClaude(m, error) || error instanceof BrowserWaiting) { postponed = true; return }
          if (m.execution?.provider === 'claude' && node.tool !== 'browser') {
            const status = error instanceof Problem ? error.status : 502
            const reason = claudeFailure(status)
            if (retries < 1 && [413, 502, 504].includes(status)) {
              m.steps[node.id] = { state: 'queued', retries: retries + 1, error: reason }
              event(m, 'step.retrying', node.id)
              return
            }
            m.steps[node.id] = { state: 'failed', error: reason }
          } else m.steps[node.id] = { ...fail }
          event(m, 'step.failed', node.id)
        }
      }))
    }
    await this.finish(m, owner, eventCount, false, postponed)
  }

  private async finish(m: Mission, owner: string, eventCount: number, retry = false, postponed = false) {
    await this.store.change(m.id, current => {
      if (!current || current.lease?.id !== owner) return { value: undefined }
      delete m.lease
      m.chat = current.chat
      if (current.canvas) m.canvas = current.canvas
      m.events = current.events.concat(m.events.slice(eventCount).map((e, i) => ({ ...e, id: current.events.length + i + 1 })))
      for (const decision of m.decisions) if (!decision.choice) decision.version = latest(m)!.version
      if (postponed) {
        m.attempts = 0
        m.state = 'waiting'
        m.nextRunAt = this.clock() + (m.browserUrl ? 30_000 : 5 * 60_000)
      } else if (retry) {
        if (m.attempts >= 3) {
          m.state = 'failed'; m.nextRunAt = null
          event(m, 'mission.failed', 'El modelo no devolvió un plan válido.')
        } else {
          m.nextRunAt = this.clock() + 15_000 * m.attempts
        }
      } else {
        m.attempts = 0
        settle(m, this.clock())
      }
      return { value: undefined, mission: m }
    })
  }

  async resolve(id: string, stepId: string, version: number, choice: 'approve' | 'reject') {
    return this.store.change(id, m => {
      const now = this.clock()
      const d = m?.decisions.find(decision => decision.stepId === stepId)
      if (!m || !d) throw new Problem(404, 'Decisión inexistente.')
      if (terminal(m) || d.choice || d.expiresAt <= now || d.version !== version || (m.lease && m.lease.until > now)) throw new Problem(409, 'La decisión cambió, caducó o la misión sigue actualizándose.')
      delete m.lease
      d.choice = choice
      m.steps[stepId] = { state: choice === 'approve' ? 'queued' : 'rejected' }
      event(m, 'decision.resolved', stepId)
      settle(m, now)
      return { value: m, mission: m }
    })
  }

  async cancel(id: string) {
    return this.store.change(id, m => {
      if (!m) throw new Problem(404, 'Misión inexistente.')
      if (terminal(m)) throw new Problem(409, 'La misión ya terminó.')
      delete m.lease
      m.nextRunAt = null
      m.state = 'cancelled'
      event(m, 'mission.cancelled')
      return { value: m, mission: m }
    })
  }

  async retry(id: string) {
    return this.store.change(id, m => {
      if (!m) throw new Problem(404, 'Misión inexistente.')
      const plan = latest(m)
      if (m.state !== 'failed' || m.browserUrl || (plan && !plan.nodes.some(node => m.steps[node.id].state === 'failed' && dependencies(m, node)))) {
        throw new Problem(409, 'Esta misión no se puede reintentar.')
      }
      for (const [stepId, step] of Object.entries(m.steps)) {
        if (step.state === 'failed') m.steps[stepId] = { state: 'queued' }
      }
      m.attempts = 0
      delete m.lease
      event(m, 'mission.retried')
      if (plan) settle(m, this.clock())
      else { m.state = 'queued'; m.nextRunAt = this.clock() }
      return { value: m, mission: m }
    })
  }

  async chat(id: string, question: string) {
    const m = await this.store.read(id)
    if (!m) throw new Problem(404, 'Misión inexistente.')
    if (m.chat.length >= 19) throw new Problem(409, 'Esta misión alcanzó el límite de mensajes.')
    const context = [...m.chat.slice(-5).map(msg => msg.text), ...Object.values(m.steps).flatMap(step => step.output ? [step.output] : []).slice(-3)]
    const response = (await this.selectModel(m).reply(m.goal, question, context)).slice(0, 6500)
    return this.store.change(id, current => {
      if (!current || current.chat.length >= 19) throw new Problem(409, 'Esta misión alcanzó el límite de mensajes.')
      current.chat.push({ role: 'user', text: question }, { role: 'assistant', text: response })
      event(current, 'chat.updated')
      return { value: current, mission: current }
    })
  }
}
