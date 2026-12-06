import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { BrowserWaiting } from './browser.ts'
import { claudeFailure } from './claude.ts'
import { checkedPlan, dependencies, event, finalOutput, latest, needsDecision, nodeSchema, OutputLimit, Problem, settle, terminal } from './mission.ts'
import type { Activity, Block, Mission, Node } from './mission.ts'
import { ProjectProblem, type ProjectWorkspace } from './project.ts'
import type { ProjectDelivery } from './project-delivery.ts'
import { instantiate } from './recipes.ts'
import type { Store } from './store.ts'
import { ModelFormatError, type Model } from './model.ts'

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
const recoveryBudget = 6
const projectRepairAttempts = 18
const projectRepairTime = 35 * 60_000
const leaseDuration = 90_000
type CodeModel = { model: Model; provider: NonNullable<Mission['execution']>['provider'] }
function halt(m: Mission, block: Block) {
  if (m.block) return
  m.block = block
  event(m, 'mission.attention', block.message)
}

function stepInputs(m: Mission, node: Node) {
  const nodes = new Map(latest(m)!.nodes.map(step => [step.id, step]))
  const visited = new Set<string>()
  function visit(id: string) {
    if (visited.has(id)) return
    for (const predecessor of nodes.get(id)!.dependsOn) visit(predecessor)
    visited.add(id)
  }
  for (const id of node.dependsOn) visit(id)
  return [...visited].flatMap(id => m.steps[id].output ? [m.steps[id].output!] : [])
}

export class Engine {
  private store: Store
  private selectModel: (m: Mission) => Model
  private clock: () => number
  private visit?: (m: Mission) => Promise<string>
  private projectWorkspace?: ProjectWorkspace
  private projectDelivery?: ProjectDelivery
  private selectCodeModel?: (m: Mission) => CodeModel
  constructor(store: Store, model: Model | ((m: Mission) => Model), clock = Date.now, visit?: (m: Mission) => Promise<string>,
    projectWorkspace?: ProjectWorkspace, projectDelivery?: ProjectDelivery, selectCodeModel?: (m: Mission) => CodeModel) {
    this.store = store
    this.selectModel = typeof model === 'function' ? model : () => model
    this.clock = clock
    this.visit = visit
    this.projectWorkspace = projectWorkspace
    this.projectDelivery = projectDelivery
    this.selectCodeModel = selectCodeModel
  }

  async create(key: string, input: { goal: string; recipe?: string; params?: Record<string, string>; execution?: Mission['execution']; browserUrl?: string; threadId?: string; project?: Mission['project'] }) {
    const id = hash(key)
    const signature = hash(JSON.stringify([input.goal, input.recipe, Object.entries(input.params ?? {}).sort(), ...(input.execution ? [input.execution] : []),
      ...(input.browserUrl ? [input.browserUrl] : []), ...(input.threadId ? [input.threadId] : []), ...(input.project ? [{ project: input.project }] : [])]))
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
        ...(input.threadId ? { threadId: input.threadId } : {}),
        ...(input.project ? { project: input.project } : {}),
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
        halt(m, { kind: 'recovery', message: 'La ejecución se interrumpió varias veces. Reanuda la misión o cancélala.' })
        m.state = 'waiting'; m.nextRunAt = null; delete m.lease; delete m.activity; delete m.retrying
        return { value: undefined, mission: m }
      }
      m.lease = { id: owner, until: now + leaseDuration }
      m.nextRunAt = m.lease.until
      m.state = 'running'
      const plan = latest(m)
      const stepIds = plan?.nodes.filter(node => m.steps[node.id].state === 'queued' && dependencies(m, node) &&
        (!needsDecision(node) || m.decisions.some(d => d.stepId === node.id && d.choice === 'approve'))).slice(0, 3).map(node => node.id) ?? []
      m.activity = { phase: !plan ? 'planning' : plan.nodes.every(node => m.steps[node.id].state === 'done') ? 'verifying' : 'steps',
        startedAt: now, heartbeatAt: now, stepIds }
      event(m, 'mission.working')
      return { value: m, mission: m }
    })
    if (!claimed) return
    const m = claimed
    const model = this.selectModel(m)
    const now = this.clock()
    const eventCount = m.events.length
    const previews: NonNullable<Activity['previews']> = {}
    let renewing: Promise<unknown> | undefined
    const renew = () => {
      if (renewing) return renewing
      renewing = this.store.change(m.id, current => {
        if (current?.lease?.id !== owner || !current.activity) return { value: undefined }
        const now = this.clock()
        current.lease.until = now + leaseDuration
        current.nextRunAt = current.lease.until
        current.activity.heartbeatAt = now
        if (Object.keys(previews).length) current.activity.previews = { ...previews }
        if (m.activity?.projectStage) current.activity.projectStage = m.activity.projectStage
        if (m.projectBuildAttempts) current.projectBuildAttempts = m.projectBuildAttempts
        return { value: undefined, mission: current }
      }).catch(() => {}).finally(() => { renewing = undefined })
      return renewing
    }
    const projectStage = async (stage: NonNullable<Activity['projectStage']>) => {
      if (!m.projectChange || !m.activity) return
      m.activity.projectStage = stage
      if (stage === 'build') m.projectBuildAttempts = (m.projectBuildAttempts ?? 0) + 1
      await renewing
      await renew()
    }
    const heartbeat = setInterval(renew, 5000)
    const progress = (stepId: string) => (delta: string) => { previews[stepId] = ((previews[stepId] ?? '') + delta).slice(0, 3200) }
    let defer = 0
    const recover = (error: unknown, node?: Node, provider = m.execution?.provider) => {
      if (error instanceof BrowserWaiting) { defer = Math.max(defer, 30_000); return }
      const claude = provider === 'claude' && node?.tool !== 'browser'
      const status = error instanceof Problem ? error.status : 502
      const reason = error instanceof OutputLimit || error instanceof ModelFormatError || error instanceof ProjectProblem ? error.message
        : error instanceof z.ZodError ? 'La respuesta no cumple el formato esperado.'
        : claude ? claudeFailure(status) : 'No se obtuvo una respuesta válida en este intento.'
      const step = node && m.steps[node.id]
      const stepId = node ? { stepId: node.id } : {}
      if (step) step.error = reason
      if (error instanceof ProjectProblem && status === 403) {
        halt(m, { kind: 'access', message: reason, ...stepId })
        return
      }
      if (claude && (status === 409 || status === 429)) {
        halt(m, { kind: status === 429 ? 'quota' : 'access', message: node?.tool === 'workspace' && status === 429 && error instanceof Problem ? error.message : reason, ...stepId })
        return
      }
      const previewFailure = node?.tool === 'project-preview' && error instanceof ProjectProblem && status === 422 && m.steps.build
      if (previewFailure || node?.tool === 'workspace' && m.projectRepair) {
        const repair = m.projectRepairState ??= { attempts: 0, startedAt: this.clock(), hashes: [], repeated: false, failure: 'build' }
        const expired = this.clock() - repair.startedAt >= projectRepairTime
        if (expired || repair.attempts >= projectRepairAttempts) {
          const budget = expired ? '35 minutos de reparación' : projectRepairAttempts + ' intentos automáticos de reparación'
          halt(m, { kind: 'recovery', message: 'Se agotó el presupuesto de ' + budget + ' sin superar la validación. Último fallo: ' + reason, ...stepId })
          return
        }
        const attempt = repair.attempts + 1
        defer = Math.max(defer, Math.min(15_000, 3_000 * attempt))
        m.retrying = { attempt, at: this.clock() + defer, message: reason, ...stepId }
        if (step) step.retries = repair.attempts
        if (previewFailure) {
          m.projectRepair = reason
          repair.failure = 'preview'
          m.steps.build = { state: 'queued', error: reason }
          delete m.projectBuild
          delete m.projectPreview
          this.publish(m, latest(m)!.nodes, 'Corregir React tras la prueba del navegador: ' + reason)
        }
        event(m, 'step.retrying', node!.id)
        return
      }
      const count = m.recoveries ?? 0
      if (count >= recoveryBudget) {
        halt(m, { kind: 'recovery', message: reason + ' Se agotó el presupuesto de recuperación. Reanuda o cancela la misión.', ...stepId })
        return
      }
      m.recoveries = count + 1
      defer = Math.max(defer, 5_000 * 2 ** Math.min(count, 4))
      m.retrying = { attempt: count + 1, at: this.clock() + defer, message: reason, ...stepId }
      if (step && node) {
        step.retries = (step.retries ?? 0) + 1
        if (step.retries === 2 && !['browser', 'authorize', 'project-preview', 'project-release'].includes(node.tool)) {
          const revised = latest(m)!.nodes.map(item => item.id === node.id ? {
            ...item, instruction: item.instruction.slice(0, 460) +
              ' Enfoque alternativo: resuelve primero el núcleo con los datos disponibles y entrega una síntesis breve. Explicita las limitaciones.',
          } : item)
          this.publish(m, checkedPlan(revised), 'Enfoque alternativo para «' + node.title + '»: ' + reason)
        }
        event(m, 'step.retrying', node.id)
      } else event(m, 'plan.retrying', reason)
    }
    delete m.retrying
    try {
    if (!latest(m)) {
      try {
        const project = m.project === 'web' && this.projectWorkspace?.available
        const publishPrivate = project && this.projectDelivery && model.projectRelease &&
          z.object({ private: z.boolean() }).strict().parse(await model.projectRelease(m.goal)).private
        const nodes = project ? checkedPlan([
          { id: 'design', title: 'Diseñar la experiencia', instruction: 'Define la estructura visual, interacciones, criterios de aceptación y contenidos para una web de una página.',
            tool: 'draft', dependsOn: [], risks: [] },
          { id: 'build', title: 'Implementar, compilar y probar', instruction: 'Genera el código y ejecuta las pruebas en el sandbox.',
            tool: 'workspace', dependsOn: ['design'], risks: [] },
          ...(this.projectDelivery ? [{ id: 'preview', title: 'Probar la vista en Chromium',
            instruction: 'Comprueba el renderizado y las interacciones seguras sin red.', tool: 'project-preview', dependsOn: ['build'], risks: [] }] : []),
          ...(publishPrivate ? [{ id: 'private-release', title: 'Activar el despliegue privado',
            instruction: 'Con aprobación del titular, activa una versión privada y vuelve a probar el HTML almacenado.',
            tool: 'project-release', dependsOn: ['preview'], risks: ['publication'] }] : []),
        ]) : checkedPlan(await model.plan(m.goal + (m.recoveries ? '\nPropón un plan mínimo de hasta tres pasos. Devuelve solo el array JSON solicitado, sin explicaciones adicionales.' : '')))
        if (!project && nodes.some(node => ['browser', 'workspace', 'project-preview', 'project-release'].includes(node.tool))) {
          throw new Error('La herramienta requiere una solicitud explícita.')
        }
        this.publish(m, nodes, 'Plan inicial')
      }
      catch (error) {
        recover(error)
        await this.finish(m, owner, eventCount, defer)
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
          m.decisions.push({ id: `${m.id}.${node.id}`, stepId: node.id, version: latest(m)!.version, expiresAt: now + 86_400_000,
            ...(node.tool === 'project-release' && m.projectPreview ? { projectSha256: m.projectPreview.sha256 } : {}) })
          event(m, 'decision.requested', node.id)
          return
        }
        const retries = m.steps[node.id].retries ?? 0
        const inputs = stepInputs(m, node)
        const safeNode = retries && m.steps[node.id].error ? { ...node, instruction: node.instruction.slice(0, 460) +
          ' Intento anterior: ' + m.steps[node.id].error + ' Limita la respuesta al entregable esencial.' } : node
        let code: CodeModel | undefined
        try {
          if (node.tool === 'workspace') code = this.selectCodeModel?.(m)
          if (node.tool === 'expand') {
            const { reason, node: extra } = revision.parse(await model.expand(m.goal, safeNode, inputs))
            const extraId = 'step-' + randomUUID()
            const nodes = latest(m)!.nodes.map(n => n.dependsOn.includes(node.id) ? { ...n, dependsOn: [...n.dependsOn, extraId] } : n)
            this.publish(m, checkedPlan([...nodes, { ...extra, id: extraId, dependsOn: [node.id] }]), reason)
            m.steps[node.id] = { state: 'done', output: reason }
          } else {
            const output = node.tool === 'authorize'
              ? 'Aprobado. No se ha ejecutado ninguna acción externa.'
              : node.tool === 'browser'
                ? await (m.browserUrl && this.visit ? this.visit(m) : Promise.reject(new Error('Navegador no configurado.')))
                : node.tool === 'workspace'
                  ? await (this.projectWorkspace?.build(m, code?.model ?? model, inputs, progress(node.id), () => projectStage('build')) ??
                    Promise.reject(new ProjectProblem(403, 'El workspace de desarrollo no está habilitado.')))
                  : node.tool === 'project-preview'
                    ? await (this.projectDelivery?.check(m, model) ?? Promise.reject(new ProjectProblem(403, 'El operador de vista privada no está habilitado.')))
                    : node.tool === 'project-release'
                      ? await (this.projectDelivery && m.projectPreview && m.decisions.some(d => d.stepId === node.id &&
                        d.choice === 'approve' && d.projectSha256 === m.projectPreview!.sha256) ? this.projectDelivery.release(m, undefined, () => projectStage('retest'))
                        : Promise.reject(new ProjectProblem(403, 'Falta aprobación para la huella de la versión privada.')))
                      : await model.run(m.projectChange && node.tool === 'draft' ? m.goal + '\n\nCambio solicitado: ' + m.projectChange.text : m.goal,
                        safeNode, inputs, progress(node.id))
            if (Buffer.byteLength(output) > 28_000) throw new OutputLimit()
            m.steps[node.id] = { state: 'done', output }
            if (node.tool === 'project-preview' || node.tool === 'workspace' && !latest(m)!.nodes.some(item => item.tool === 'project-preview')) {
              delete m.projectRepairState
            }
          }
          event(m, 'step.completed', node.id)
        } catch (error) {
          recover(error, node, code?.provider)
        }
      }))
      const plan = latest(m)!
      if (!ready.length && !m.block && m.verifiedVersion !== plan.version && plan.nodes.every(node => m.steps[node.id].state === 'done')) {
        try {
          const result = finalOutput(m)
          const verdict = plan.nodes.some(node => node.tool === 'project-preview') && m.projectPreview?.digest === m.projectBuild?.digest &&
            !!m.projectPreview && (!plan.nodes.some(node => node.tool === 'project-release') || !!m.projectRelease)
            ? { ok: true, reason: 'Compilación y comprobaciones de navegador verificadas.' }
            : result ? z.object({ ok: z.boolean(), reason: z.string().trim().min(1).max(400) }).parse(
            await model.verify(m.goal, result),
          ) : { ok: false, reason: 'El plan no produjo un entregable.' }
          if (verdict.ok) {
            m.verifiedVersion = plan.version
            event(m, 'mission.verified')
          } else if ((m.recoveries ?? 0) >= recoveryBudget || plan.nodes.length >= 12) {
            halt(m, { kind: 'recovery', message: 'La verificación no pudo confirmar que el resultado cumpla el objetivo. ' + verdict.reason })
          } else {
            m.recoveries = (m.recoveries ?? 0) + 1
            const prerequisites = plan.nodes.filter(node => !plan.nodes.some(other => other.dependsOn.includes(node.id))).map(node => node.id)
            this.publish(m, checkedPlan([...plan.nodes, { id: 'correction-' + randomUUID(), title: 'Completar el entregable',
              instruction: 'Entrega un resultado completo que corrija esta carencia: ' + verdict.reason,
              tool: 'draft', dependsOn: prerequisites, risks: [] }]), 'Verificación: ' + verdict.reason)
          }
        } catch (error) { recover(error) }
      }
    }
    await this.finish(m, owner, eventCount, defer)
    } finally { clearInterval(heartbeat) }
  }

  private async finish(m: Mission, owner: string, eventCount: number, defer = 0) {
    await this.store.change(m.id, current => {
      if (!current || current.lease?.id !== owner) return { value: undefined }
      delete m.lease
      delete m.activity
      m.chat = current.chat
      if (current.canvas) m.canvas = current.canvas
      m.events = current.events.concat(m.events.slice(eventCount).map((e, i) => ({ ...e, id: current.events.length + i + 1 })))
      for (const decision of m.decisions) if (!decision.choice) decision.version = latest(m)!.version
      m.attempts = 0
      if (m.events.length === current.events.length) event(m, 'mission.work_updated')
      if (m.block) {
        delete m.retrying
        m.state = 'waiting'; m.nextRunAt = null
      } else if (defer) {
        m.state = 'running'; m.nextRunAt = this.clock() + defer
        if (m.retrying) m.retrying.at = m.nextRunAt
      } else {
        settle(m, this.clock())
      }
      return { value: undefined, mission: m }
    })
  }

  async reviseProject(id: string, text: string, generation: string) {
    return this.store.change(id, m => {
      if (!m) throw new Problem(404, 'Misión inexistente.')
      const release = m.projectRelease
      const base = release?.revisions.find(revision => revision.version === release.active)
      const nodes = latest(m)?.nodes
      if (m.project !== 'web' || !terminal(m) || release?.generation !== generation || !base ||
          !nodes?.some(node => node.tool === 'project-release') || release.revisions.length >= 12) {
        throw new Problem(409, 'Se necesita una versión privada activa, sin otra iteración en curso y con espacio para una nueva revisión.')
      }
      if (!this.projectWorkspace?.available || !this.projectDelivery) throw new Problem(503, 'La revisión privada no está habilitada.')
      m.projectChange = { text, baseDigest: base.digest }
      m.projectRepair = 'Cambio solicitado sobre la versión privada activa: ' + text
      delete m.projectDraft
      delete m.projectBuildAttempts
      delete m.projectPreview
      delete m.projectRepairState
      delete m.projectTestFailures
      delete m.projectBrowserChecks
      delete m.projectBrowserEvidence
      delete m.result
      delete m.verifiedVersion
      delete m.lease
      delete m.block
      delete m.activity
      delete m.retrying
      m.attempts = 0
      m.recoveries = 0
      m.steps = {}
      m.decisions = []
      m.chat.push({ role: 'user', text })
      this.publish(m, nodes, 'Cambio sobre la versión privada v' + base.version)
      event(m, 'project.revision_requested')
      settle(m, this.clock())
      return { value: m, mission: m }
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
      delete m.block
      delete m.activity
      delete m.retrying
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
      if (!(m.state === 'waiting' && m.block) && (m.state !== 'failed' || m.browserUrl ||
          (plan && !plan.nodes.some(node => m.steps[node.id].state === 'failed' && dependencies(m, node))))) {
        throw new Problem(409, 'Esta misión no se puede reintentar.')
      }
      for (const [stepId, step] of Object.entries(m.steps)) {
        if (step.state === 'failed') m.steps[stepId] = { state: 'queued' }
        else if (step.state === 'queued') { delete step.retries; delete step.error }
      }
      m.attempts = 0
      m.recoveries = 0
      if (m.projectRepairState) {
        m.projectRepairState.attempts = 0
        m.projectRepairState.startedAt = this.clock()
        m.projectRepairState.repeated = true
      }
      delete m.block
      delete m.lease
      delete m.activity
      delete m.retrying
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
    const response = await this.selectModel(m).reply(m.goal, question, context)
    if (Buffer.byteLength(response) > 28_000) throw new OutputLimit()
    return this.store.change(id, current => {
      if (!current || current.chat.length >= 19) throw new Problem(409, 'Esta misión alcanzó el límite de mensajes.')
      current.chat.push({ role: 'user', text: question }, { role: 'assistant', text: response })
      event(current, 'chat.updated')
      return { value: current, mission: current }
    })
  }
}
