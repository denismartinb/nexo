import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, Plus } from 'lucide-react'
import { AppShell, Heading, usePage } from './app-shell'
import { Glyph } from './glyph'
import { LiveRuns, LiveAutomations } from './live-automations'
import type { Agenda, Rule } from './live-automations'
import { LiveClaude } from './live-claude'
import type { ClaudeStatus } from './live-claude'
import { LiveBrowser } from './live-browser'
import { LiveCanvas } from './live-canvas'
import { LiveProject } from './live-project'
import { mergeSnapshot } from './live-sync'

const labels = { queued: 'Trabajando', running: 'Trabajando', waiting: 'Necesita tu atención', completed: 'Completada', failed: 'Incompleta', cancelled: 'Incompleta' }
const stepLabels = { queued: 'En cola', running: 'Trabajando', waiting: 'Necesita tu atención', done: 'Completado', rejected: 'Rechazado', failed: 'Incompleto' }
const risks = { cost: 'coste', publication: 'publicación', personal_data: 'datos personales', irreversible: 'acción irreversible' }
type MissionState = keyof typeof labels
type StepState = keyof typeof stepLabels
type Item = { id: string; goal: string; state: MissionState; pending: number; createdAt?: number }
type ModelChoice = { id: string; label: string; provider: 'claude' | 'vertex'; available: boolean; reason?: string }
type ModelCatalog = { default: string; models: ModelChoice[] }
type Node = { id: string; title: string; instruction: string; dependsOn: string[]; risks: (keyof typeof risks)[] }
type Mission = Item & {
  model?: string; browserUrl?: string; project?: 'web'; projectBuild?: { digest: string }
  activity?: { phase: 'planning' | 'steps' | 'verifying'; startedAt: number; heartbeatAt: number; stepIds: string[]; previews?: Record<string, string> }
  retrying?: { attempt: number; at: number; message: string }; result?: string
  block?: { kind: 'quota' | 'access' | 'recovery'; message: string }
  plan: { version: number; reason: string; nodes: Node[] }[]
  steps: Record<string, { state: StepState; output?: string; error?: string }>
  decisions: { id: string; stepId: string; version: number; choice?: string; expiresAt: number }[]
  chat: { role: 'user' | 'assistant'; text: string }[]
  events: { id: number }[]
}
type Starter = { label: string; goal: string; project?: Mission['project'] }
const starters: Starter[] = [
  { label: 'Revisar un informe', goal: 'Ayúdame a revisar un informe. Prepara una lista de comprobación de calidad y claridad.' },
  { label: 'Crear una página web', goal: 'Diseña una página web estática para presentar mi proyecto. Propón su estructura y contenido.', project: 'web' },
  { label: 'Preparar una tabla', goal: 'Compara estas opciones en una tabla y termina con una recomendación: ' },
]

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/v1/' + path, { ...init, cache: 'no-store' })
  if (response.status === 401 || response.status === 403) throw new Error('Esta función requiere acceso de propietario.')
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('No se pudo conectar con Nexo.')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? 'No se pudo completar la operación.')
  return data as T
}
function post<T>(path: string, data: unknown, extra?: Record<string, string>) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', ...extra } })
}
function running(state: MissionState) { return ['queued', 'running', 'waiting'].includes(state) }
function stepState(node: Node, mission: Mission) { return mission.steps[node.id]?.state ?? 'queued' }
function missionStatus(item: Item) { return labels[item.state] }
function subagentStatus(node: Node, mission: Mission) { return stepLabels[stepState(node, mission)] }
function activeNodes(mission?: Mission) { return mission?.plan.at(-1)?.nodes ?? [] }
function currentOutput(node: Node, mission: Mission) {
  return mission.steps[node.id]?.output ?? mission.activity?.previews?.[node.id] ?? ''
}
function statusClass(state: string) {
  return ['queued', 'running'].includes(state) ? 'is-active' : state === 'done' || state === 'completed' ? 'is-done' : ''
}

export function Connected({ demo }: { demo: ReactNode }) {
  const [ownerAccess, setOwnerAccess] = useState<boolean>()
  const [mode, setMode] = useState<'loading' | 'demo' | 'live'>(() => new URLSearchParams(location.search).has('demo') || location.protocol === 'file:' ? 'demo' : 'loading')
  useEffect(() => {
    if (mode !== 'loading') return
    const controller = new AbortController()
    request<{ service: string; ownerAccess?: boolean }>('health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(result => { setOwnerAccess(result.ownerAccess); setMode(result.service === 'nexo' ? 'live' : 'demo') })
      .catch(() => { if (!controller.signal.aborted) setMode('demo') })
    return () => controller.abort()
  }, [mode])
  if (mode === 'loading') return <div className="content" role="status">Abriendo Nexo…</div>
  return mode === 'demo' ? demo : <Live ownerAccess={ownerAccess} />
}

function LiveSidebar({ page, navigate, items, selected, mission, child, openMission, openChild, startNew, agenda }: {
  page: string; navigate(page: 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'): void
  items: Item[]; selected: string; mission?: Mission; child: string
  openMission(id: string): void; openChild(id: string): void; startNew(): void; agenda: Agenda
}) {
  const openMissionItem = page === 'mision'
    ? items.find(item => item.id === selected) ?? (mission?.id === selected ? mission : undefined)
    : undefined
  const active = items.filter(item => running(item.state) || item.id === openMissionItem?.id)
  if (openMissionItem && !active.some(item => item.id === openMissionItem.id)) active.unshift(openMissionItem)
  const done = items.filter(item => !running(item.state) && item.id !== openMissionItem?.id)
  const needs = items.filter(item => item.pending > 0)
  const nodes = activeNodes(mission)
  return <div className="nx-sidebar">
    <a href="#inicio" className="nx-brand" onClick={() => navigate('inicio')}><span className="nx-orb" aria-hidden="true" /><strong>Nexo</strong></a>
    <button type="button" className="button primary nx-new" onClick={startNew}><Plus size={17} /> Nueva misión</button>
    <section className="nx-side-section" aria-labelledby="nx-attention-title">
      <h2 id="nx-attention-title">Te necesita</h2>
      {needs.length || agenda.pendingEmail.length
        ? <div className="nx-attention-list">{needs.map(item => <button key={item.id} onClick={() => openMission(item.id)}>{item.goal}<small>{item.pending} {item.pending === 1 ? 'decisión pendiente' : 'decisiones pendientes'}</small></button>)}
          {agenda.pendingEmail.length > 0 && <button onClick={() => navigate('atencion')}>{agenda.pendingEmail.length} correos esperan tu aprobación</button>}</div>
        : <p className="nx-empty">Nada está esperando tu atención</p>}
    </section>
    <nav className="nx-side-section nx-mission-nav" aria-label="Misiones">
      <h2>Misiones</h2>
      {active.map(item => {
        const expanded = item.id === selected
        return <div className="nx-mission-entry" key={item.id}>
          <button className="nx-mission-link" aria-expanded={expanded} aria-current={expanded && page === 'mision' ? child ? 'location' : 'page' : undefined} onClick={() => openMission(item.id)}>
            <span className={'nx-dot ' + (item.state === 'running' || item.state === 'queued' ? 'is-active' : '')} aria-hidden="true" />
            <span className="nx-mission-copy"><strong>{item.goal}</strong><small>{missionStatus(item)}</small></span>
            <ChevronDown className={expanded ? 'nx-chevron is-open' : 'nx-chevron'} size={15} aria-hidden="true" />
          </button>
          {expanded && nodes.length > 0 && <ul className="nx-subagent-list">{nodes.map(node => {
            const current = node.id === child
            const state = stepState(node, mission!)
            return <li key={node.id}><button className="nx-subagent-link" aria-current={current ? 'page' : undefined} onClick={() => openChild(node.id)}>
              <span className={'nx-dot ' + statusClass(state)} aria-hidden="true" /><span>{node.title}</span><small>{subagentStatus(node, mission!)}</small>
            </button></li>
          })}</ul>}
        </div>
      })}
      {active.length === 0 && !openMissionItem && <p className="nx-empty">Todavía no hay misiones en curso.</p>}
    </nav>
    <details className="nx-side-section nx-done-group">
      <summary>Hechas <span className="nx-count">{done.length}</span></summary>
      {done.map(item => <div key={item.id}><button className="nx-mission-link" aria-expanded={item.id === selected}
        aria-current={item.id === selected && page === 'mision' && !child ? 'page' : undefined} onClick={() => openMission(item.id)}>
        <span className={'nx-dot ' + statusClass(item.state)} aria-hidden="true" /><span className="nx-mission-copy"><strong>{item.goal}</strong><small>{missionStatus(item)}</small></span>
      </button>
        {item.id === selected && nodes.length > 0 && <ul className="nx-subagent-list">{nodes.map(node => {
          const current = node.id === child
          const state = stepState(node, mission!)
          return <li key={node.id}><button className="nx-subagent-link" aria-current={current ? 'page' : undefined} onClick={() => openChild(node.id)}>
            <span className={'nx-dot ' + statusClass(state)} aria-hidden="true" /><span>{node.title}</span><small>{subagentStatus(node, mission!)}</small>
          </button></li>
        })}</ul>}
      </div>)}
      {done.length === 0 && <p className="nx-empty">Aún no hay misiones terminadas.</p>}
    </details>
    <nav className="nx-side-footer" aria-label="Herramientas">
      <a href="#automatizaciones" aria-current={page === 'automatizaciones' ? 'page' : undefined} onClick={() => navigate('automatizaciones')}><Glyph name="automation" size={17} /> Automatizaciones</a>
      <a href="#actividad" aria-current={page === 'actividad' ? 'page' : undefined} onClick={() => navigate('actividad')}><Glyph name="activity" size={17} /> Actividad</a>
      <a href="#ajustes" aria-current={page === 'ajustes' ? 'page' : undefined} onClick={() => navigate('ajustes')}><Glyph name="settings" size={17} /> Ajustes</a>
    </nav>
  </div>
}

function SubagentLinks({ mission, select }: { mission: Mission; select(id: string): void }) {
  const nodes = activeNodes(mission)
  if (!nodes.length) return null
  const counts = nodes.reduce<Record<StepState, number>>((result, node) => {
    const state = stepState(node, mission)
    result[state]++
    return result
  }, { queued: 0, running: 0, waiting: 0, done: 0, rejected: 0, failed: 0 })
  const status = counts.running === nodes.length
    ? `${counts.running} ${counts.running === 1 ? 'subagente' : 'subagentes'} trabajando`
    : counts.done === nodes.length
      ? `${counts.done} ${counts.done === 1 ? 'subagente · completado' : 'subagentes · completados'}`
      : [
        counts.running && `${counts.running} trabajando`,
        counts.queued && `${counts.queued} en cola`,
        counts.waiting && `${counts.waiting} ${counts.waiting === 1 ? 'necesita' : 'necesitan'} atención`,
        counts.done && `${counts.done} completado${counts.done === 1 ? '' : 's'}`,
        counts.failed && `${counts.failed} incompleto${counts.failed === 1 ? '' : 's'}`,
        counts.rejected && `${counts.rejected} rechazado${counts.rejected === 1 ? '' : 's'}`,
      ].filter(Boolean).join(' · ')
  return <section className="nx-child-card" aria-label="Subagentes de la misión">
    <div><strong>{status}</strong><span>Abre un subagente para ver su instrucción y resultado.</span></div>
    <div className="nx-child-links">{nodes.map(node => <button key={node.id} onClick={() => select(node.id)}>
      <span className={'nx-dot ' + statusClass(stepState(node, mission))} aria-hidden="true" />
      <span className="nx-child-copy"><strong>{node.title}</strong><small>{subagentStatus(node, mission)}</small></span>
      <ArrowRight size={14} aria-hidden="true" />
    </button>)}</div>
  </section>
}

function Live({ ownerAccess }: { ownerAccess?: boolean }) {
  const { page, navigate } = usePage()
  const [items, setItems] = useState<Item[]>([])
  const [selected, setSelected] = useState('')
  const [mission, setMission] = useState<Mission>()
  const [child, setChild] = useState('')
  const [claude, setClaude] = useState<ClaudeStatus>({ state: 'disconnected', available: false, restricted: ownerAccess === false })
  const [restricted, setRestricted] = useState(ownerAccess === false)
  const [models, setModels] = useState<ModelCatalog>()
  const [selectedModel, setSelectedModel] = useState('')
  const [rules, setRules] = useState<Rule[]>([])
  const [agenda, setAgenda] = useState<Agenda>({ next: [], recent: [], pendingEmail: [] })
  const [browserAvailable, setBrowserAvailable] = useState(false)
  const [canvasAvailable, setCanvasAvailable] = useState(false)
  const [goal, setGoal] = useState('')
  const [question, setQuestion] = useState('')
  const [recipe, setRecipe] = useState('')
  const [project, setProject] = useState<Mission['project']>()
  const [browserUrl, setBrowserUrl] = useState('')
  const [fallback, setFallback] = useState('')
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { setRestricted(ownerAccess === false) }, [ownerAccess])
  async function refresh() {
    const [missionList, modelList, status, automationList, agendaData] = await Promise.all([
      request<Item[]>('missions').catch(() => []),
      request<ModelCatalog>('models').catch(() => undefined),
      request<ClaudeStatus>('claude').catch(() => undefined),
      request<Rule[]>('automations').catch(() => []),
      request<Agenda>('agenda').catch(() => ({ next: [], recent: [], pendingEmail: [] })),
    ])
    setItems(missionList)
    if (modelList) setModels(modelList)
    if (status) setClaude(status)
    setRules(automationList)
    setAgenda(agendaData)
    if (!restricted) {
      const [browser, canvas] = await Promise.all([
        request<{ available: boolean }>('browser').catch(() => ({ available: false })),
        request<{ available: boolean }>('canvas').catch(() => ({ available: false })),
      ])
      setBrowserAvailable(browser.available)
      setCanvasAvailable(canvas.available)
    }
  }
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => { void request<Item[]>('missions').then(setItems).catch(() => {}) }, 5000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!models) return
    if (!selectedModel || !models.models.some(model => model.id === selectedModel && model.available)) setSelectedModel(models.default)
  }, [models, selectedModel])
  useEffect(() => {
    if (!selected) { setMission(undefined); return }
    let active = true
    const load = () => { void request<Mission>('missions/' + selected).then(next => {
      if (!active) return
      setMission(current => mergeSnapshot(current, next))
      setItems(current => current.map(item => item.id === next.id
        ? { ...item, goal: next.goal, state: next.state, pending: next.pending, createdAt: next.createdAt }
        : item))
    }).catch(() => {}) }
    load()
    const timer = window.setInterval(load, 1200)
    return () => { active = false; window.clearInterval(timer) }
  }, [selected])

  function startNew() {
    setSelected(''); setMission(undefined); setChild(''); setGoal(''); setQuestion(''); setProject(undefined); setError('')
    navigate('inicio')
    requestAnimationFrame(() => document.getElementById('goal')?.focus())
  }
  async function openMission(id: string) {
    setSelected(id); setChild(''); setQuestion(''); navigate('mision')
    try { setMission(await request<Mission>('missions/' + id)) } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo abrir la misión.') }
  }
  function openChild(id: string) { setChild(id); navigate('mision') }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action(); await refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo completar la operación.') }
    finally { setBusy(false) }
  }
  function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const objective = goal.trim()
    if (!objective || busy || !selectedModel) return
    void perform(async () => {
      const next = await post<Mission>('missions', {
        goal: objective, model: selectedModel,
        ...(project ? { project } : {}),
        ...(recipe ? { recipe } : {}),
        ...(browserUrl.trim() && browserAvailable && selectedModel !== 'claude' ? { browserUrl: browserUrl.trim() } : {}),
        ...(selectedModel === 'claude' ? { execution: { provider: 'claude', ...(fallback ? { fallbackCents: Number(fallback) } : {}) } } : {}),
      }, { 'Idempotency-Key': crypto.randomUUID() })
      setSelected(next.id); setMission(next); setChild(''); setGoal(''); setProject(undefined); navigate('mision')
    })
  }
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = question.trim()
    if (!text || !mission) return
    void perform(async () => {
      setMission(await post<Mission>('missions/' + mission.id + '/chat', { text }))
      setQuestion('')
    })
  }
function sendKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }
  function resolve(decision: Mission['decisions'][number], choice: 'approve' | 'reject') {
    void perform(async () => {
      const [missionId, step] = decision.id.split('.')
      setMission(await post<Mission>('decisions/' + decision.id + '/resolve', { version: decision.version, choice }))
      if (missionId !== mission?.id || !step) return
    })
  }
  function resolveEmail(id: string, choice: 'approve' | 'reject') {
    void perform(async () => { await post('agenda/' + id + '/email', { choice }) })
  }
  const pending = items.filter(item => item.pending > 0)
  const attentionCount = pending.length + agenda.pendingEmail.length
  const activeItems = items.filter(item => running(item.state))
  const recentItems = items.filter(item => !running(item.state)).slice(0, 5)
  const availableModels = models?.models.filter(model => model.available) ?? []
  const selectedModelInfo = models?.models.find(model => model.id === selectedModel)
  const nodes = activeNodes(mission)
  const selectedNode = nodes.find(node => node.id === child)
  const output = mission?.result ?? (mission ? Object.values(mission.steps).flatMap(step => step.output ? [step.output] : []).at(-1) : undefined)

  const sidebar = <LiveSidebar page={page} navigate={navigate} items={items} selected={selected} mission={mission} child={child}
    openMission={id => void openMission(id)} openChild={openChild} startNew={startNew} agenda={agenda} />
  return <AppShell page={page} navigate={navigate} pending={attentionCount} startNew={startNew} liveSidebar={sidebar}
    tools={selectedNode ? <span className="nx-top-context">Subagente</span> : undefined}>
    {error && <p className="callout" role="alert">{error}</p>}
    {page === 'inicio' && <div className="nx-home">
      <header className="nx-greeting"><span className="nx-orb nx-orb-large" aria-hidden="true" /><div><p>Hola, ¿qué necesitas hoy?</p><h1>¿Qué quieres conseguir?</h1></div></header>
      <form className="nx-composer" onSubmit={launch}>
        <label htmlFor="goal" className="sr-only">¿Qué quieres conseguir?</label>
        <textarea id="goal" rows={3} maxLength={900} value={goal} onChange={event => setGoal(event.target.value)}
          onKeyDown={sendKey} placeholder="Describe el resultado que necesitas. Pulsa Enter para enviar; Shift+Enter añade una línea." required />
        <div className="nx-composer-footer">
          <button type="button" className="nx-more" aria-expanded={more} aria-controls="nx-extra-options" onClick={() => setMore(value => !value)}>
            <ChevronDown size={16} aria-hidden="true" /> Más opciones
          </button>
          <button type="submit" className="button primary nx-send" disabled={busy || !goal.trim() || !selectedModel || !selectedModelInfo?.available}>Enviar <ArrowRight size={17} /></button>
        </div>
        <div className="nx-options" id="nx-extra-options" hidden={!more}>
          <label>Modelo<select value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
            {availableModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
          </select></label>
          <label>Receta<select value={recipe} onChange={event => setRecipe(event.target.value)}>
            <option value="">Sin receta</option><option value="review-brief">Revisar un informe</option>
          </select></label>
          {browserAvailable && <label>URL del operador (opcional)<input type="url" maxLength={800} value={browserUrl} onChange={event => setBrowserUrl(event.target.value)} placeholder="https://…" /></label>}
          {selectedModel === 'claude' && <label>Límite de respaldo Gemini (¢ USD)<input type="number" min={10} max={10000} step={10} value={fallback} onChange={event => setFallback(event.target.value)} placeholder="Sin respaldo" /></label>}
        </div>
      </form>
      <div className="nx-starters" aria-label="Ideas para empezar">{starters.map(starter =>
        <button type="button" key={starter.label} onClick={() => { setGoal(starter.goal); setProject(starter.project); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }}>{starter.label}</button>)}</div>
      {claude.state !== 'connected' && <section className="nx-claude-home" aria-label="Cuenta de Claude">
        <div><strong>Usa tu cuenta de Claude</strong><p>Inicia sesión con el CLI oficial y conecta tu cuenta.</p></div>
        <LiveClaude status={claude} setStatus={setClaude} post={post} />
      </section>}
      <section className="nx-home-group"><h2>Necesita tu atención <span className="nx-count">{pending.length + agenda.pendingEmail.length}</span></h2>
        {pending.length === 0 && agenda.pendingEmail.length === 0 ? <p className="nx-empty">Nada está esperando tu atención.</p> :
          <>{pending.map(item => <button className="nx-home-mission" key={item.id} onClick={() => void openMission(item.id)}><strong>{item.goal}</strong><span>{item.pending} decisiones pendientes</span><ArrowRight size={16} /></button>)}
            {agenda.pendingEmail.length > 0 && <LiveRuns runs={agenda.pendingEmail} attention busy={busy} open={id => void openMission(id)} resolve={resolveEmail} />}</>}
      </section>
      <section className="nx-home-group"><h2>En curso <span className="nx-count">{activeItems.length}</span></h2>
        {activeItems.length ? activeItems.map(item => <button className="nx-home-mission" key={item.id} onClick={() => void openMission(item.id)}><span className="nx-dot is-active" aria-hidden="true" /><strong>{item.goal}</strong><span>{missionStatus(item)}</span><ArrowRight size={16} /></button>) : <p className="nx-empty">No hay misiones en curso.</p>}
      </section>
      <section className="nx-home-group"><h2>Recientes <span className="nx-count">{recentItems.length}</span></h2>
        {recentItems.length ? recentItems.map(item => <button className="nx-home-mission" key={item.id} onClick={() => void openMission(item.id)}><span className="nx-dot is-done" aria-hidden="true" /><strong>{item.goal}</strong><span>{missionStatus(item)}</span><ArrowRight size={16} /></button>) : <p className="nx-empty">Tus misiones recientes aparecerán aquí.</p>}
      </section>
    </div>}
    {page === 'mision' && <section className="nx-mission-view">
      {!mission && <p role="status">Abriendo misión…</p>}
      {mission && selectedNode && <div className="nx-subagent-view">
        <nav aria-label="Ruta de navegación" className="nx-breadcrumb"><button onClick={() => setChild('')}>Misión</button><span aria-hidden="true">›</span><span>Subagente</span></nav>
        <header className="nx-subagent-heading"><span className={'nx-dot ' + statusClass(stepState(selectedNode, mission))} aria-hidden="true" /><div><h1>{selectedNode.title}</h1><p>{subagentStatus(selectedNode, mission)}</p></div><span className="badge nx-status">{subagentStatus(selectedNode, mission)}</span></header>
        <article className="nx-chat-message nx-user-message"><span>Instrucción</span><p>{selectedNode.instruction}</p></article>
        <article className="nx-chat-message nx-agent-message"><span>Respuesta del subagente</span>
          <p className="live-text">{currentOutput(selectedNode, mission) || (running(mission.state) ? 'El subagente está preparando su respuesta…' : 'Este subagente no produjo una respuesta.')}</p>
        </article>
        <button className="button secondary" onClick={() => setChild('')}>Volver a la misión</button>
      </div>}
      {mission && !selectedNode && <>
        <header className="nx-mission-heading"><span className="eyebrow">MISIÓN</span><h1>{mission.goal}</h1><span className="badge nx-status">{missionStatus(mission)}</span></header>
        {mission.block && <section className="surface stack" aria-label="La misión necesita tu atención"><h2>La misión necesita tu atención</h2><p>{mission.block.message}</p>
          <button className="button primary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/retry', {})))}>Reanudar misión</button></section>}
        {output && <section className="nx-result" aria-labelledby="nx-result-title"><span className="eyebrow">ENTREGA</span><h2 id="nx-result-title">Resultado</h2><p className="live-text">{output}</p></section>}
        {mission.projectBuild && !restricted && <LiveProject key={mission.projectBuild.digest} id={mission.id} digest={mission.projectBuild.digest} updated={mission.events.length} request={request} />}
        <SubagentLinks mission={mission} select={openChild} />
        {mission.browserUrl && !restricted && browserAvailable && <LiveBrowser key={mission.id} id={mission.id} post={post} active={running(mission.state)} />}
        {mission.decisions.filter(decision => !decision.choice).map(decision => {
          const node = nodes.find(item => item.id === decision.stepId)
          return <section className="nx-decision" key={decision.id}><span className="eyebrow">Necesita tu atención</span><h2>{node?.title ?? 'Aprobación pendiente'}</h2>
            <p>{node?.instruction}</p><small>Motivo: {node?.risks.map(risk => risks[risk]).join(', ') || 'Acción pendiente'}</small>
            <div className="card-top"><button className="button primary" disabled={busy} onClick={() => resolve(decision, 'approve')}>Aprobar</button>
              <button className="button secondary" disabled={busy} onClick={() => resolve(decision, 'reject')}>Rechazar</button></div>
          </section>
        })}
        <section className="nx-thread" aria-label="Conversación de la misión">
          <h2>Conversación</h2>
          <div className="nx-message-list">{mission.chat.filter(message => !(output && message.role === 'assistant' && message.text === output)).map((message, index) =>
            <article className={'nx-chat-message ' + (message.role === 'user' ? 'nx-user-message' : 'nx-agent-message')} key={index}>
              <span>{message.role === 'user' ? 'Tú' : 'Nexo'}</span><p className="live-text">{message.text}</p>
            </article>)}</div>
          <form className="nx-followup" onSubmit={send}><label htmlFor="mission-message">Pide un cambio o añade instrucciones</label>
            <textarea id="mission-message" rows={2} maxLength={900} value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={sendKey} />
            <button className="button primary" disabled={busy || !question.trim()}>Enviar</button>
          </form>
        </section>
        <details className="nx-plan" open={running(mission.state)}><summary>Plan y progreso <span>{nodes.filter(node => mission.steps[node.id]?.state === 'done').length}/{nodes.length}</span></summary>
          <div className="nx-plan-history">{mission.plan.map(revision => <p key={revision.version}><strong>v{revision.version}</strong> · {revision.reason}</p>)}</div>
          <div className="nx-plan-list">{nodes.map(node => <article className="nx-plan-step" key={node.id}>
            <div className="nx-step-title"><span className={'nx-dot ' + statusClass(stepState(node, mission))} aria-hidden="true" /><h3>{node.title}</h3><small>{subagentStatus(node, mission)}</small></div>
            <p>{node.instruction}</p>{mission.steps[node.id]?.error && <p role="alert">{mission.steps[node.id].error}</p>}
            {currentOutput(node, mission) && <details><summary>Ver resultado del paso</summary><p className="live-text">{currentOutput(node, mission)}</p></details>}
          </article>)}</div>
        </details>
        {running(mission.state) && <button className="button secondary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/cancel', {})))}>Cancelar misión</button>}
        {mission.state === 'failed' && <button className="button primary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/retry', {})))}>Reintentar misión</button>}
        {!restricted && canvasAvailable && <section className="nx-tools"><h2>Entregables</h2><LiveCanvas id={mission.id} request={request} post={post} completed={mission.state === 'completed'} project={mission.project === 'web'} /></section>}
      </>}
      {!mission && selected === '' && <p>Elige una misión o empieza una nueva.</p>}
    </section>}
    {page === 'ajustes' && <div className="nx-settings">
      <Heading title="Ajustes" icon="settings" />
      <section className="surface stack" aria-labelledby="nx-claude-title"><div><h2 id="nx-claude-title">Cuenta de Claude</h2><p>Inicio de sesión oficial de Claude Code: abre claude.ai y pega aquí el código que te proporciona el CLI.</p></div>
        <LiveClaude status={claude} setStatus={setClaude} post={post} />
      </section>
      <section className="surface stack" aria-labelledby="nx-models-title"><h2 id="nx-models-title">Modelos</h2>
        <p>La disponibilidad se comprueba con una consulta breve a Vertex AI. Claude usa la cuenta conectada mediante el worker oficial.</p>
        <ul className="nx-model-list">{models?.models.map(model => <li key={model.id}><span className={'nx-model-state ' + (model.available ? 'available' : '')} aria-hidden="true" />
          <div><strong>{model.label}</strong><small>{model.available ? 'Disponible' : model.reason ?? 'No disponible'}</small></div></li>) ?? <li role="status">Comprobando modelos…</li>}</ul>
      </section>
      <section className="surface stack" aria-labelledby="nx-permissions-title"><h2 id="nx-permissions-title">Permisos y capacidades</h2>
        {restricted && <p className="callout">Algunas capacidades requieren acceso de propietario.</p>}
        <ul className="nx-capabilities"><li>Navegador: {browserAvailable && !restricted ? 'disponible para sitios autorizados' : 'no habilitado para esta sesión'}</li>
          <li>Lienzo: {canvasAvailable && !restricted ? 'disponible en privado' : 'no disponible'}</li>
          <li>Los envíos externos requieren una aprobación explícita antes de ejecutarse.</li></ul>
      </section>
    </div>}
    {page === 'automatizaciones' && <div className="nx-automation-page"><Heading title="Automatizaciones" icon="automation" />
      <LiveAutomations rules={rules} post={post} perform={action => { void perform(action) }} busy={busy} /></div>}
    {page === 'actividad' && <div className="nx-activity-page"><Heading title="Actividad" icon="activity" />
      <LiveRuns runs={agenda.recent} busy={busy} open={id => void openMission(id)} resolve={resolveEmail} /></div>}
    {page === 'atencion' && <div className="nx-activity-page"><Heading title="Necesita tu atención" icon="attention" />
      <LiveRuns runs={agenda.pendingEmail} attention busy={busy} open={id => void openMission(id)} resolve={resolveEmail} />
      {pending.map(item => <button className="nx-home-mission" key={item.id} onClick={() => void openMission(item.id)}><strong>{item.goal}</strong><span>{item.pending} decisiones pendientes</span><ArrowRight size={16} /></button>)}</div>}
  </AppShell>
}
