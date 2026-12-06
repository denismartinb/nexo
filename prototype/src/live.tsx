import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowRight, ArrowUp, ChevronDown, ChevronRight, Ellipsis, List, Plus, TriangleAlert } from 'lucide-react'
import { AppShell, usePage } from './app-shell'
import { missionTitle } from './mission-title'
import { Glyph } from './glyph'
import { LiveRuns, LiveAutomations } from './live-automations'
import type { Agenda, Rule } from './live-automations'
import { LiveClaude } from './live-claude'
import type { ClaudeStatus } from './live-claude'
import { LiveBrowser } from './live-browser'
import { LiveCanvas } from './live-canvas'
import { LiveProject } from './live-project'
import { mergeSnapshot } from './live-sync'
import { attentionCardSummary, attentionCardTitle, missionAttention, sumAttentionCount, type AttentionCardKind } from './live-attention'
import { extractHtmlDocument, removeHtmlDocumentFence } from './web-preview'
import { HtmlPreview } from './web-preview-view'

const labels = { queued: 'En curso', running: 'En curso', waiting: 'Te necesita', completed: 'Completado', failed: 'Incompleto', cancelled: 'Cancelada' }
const stepLabels = { queued: 'En curso', running: 'En curso', waiting: 'Te necesita', done: 'Completado', rejected: 'Rechazado', failed: 'Incompleto' }
const risks = { cost: 'coste', publication: 'publicación', personal_data: 'datos personales', irreversible: 'acción irreversible' }
type MissionState = keyof typeof labels
type StepState = keyof typeof stepLabels
type Item = { id: string; goal: string; state: MissionState; pending: number; blocked?: boolean; createdAt?: number }
type ModelChoice = { id: string; label: string; provider: 'claude' | 'vertex'; available: boolean; reason?: string }
type ModelCatalog = { default: string; models: ModelChoice[] }
type Node = { id: string; title: string; instruction: string; dependsOn: string[]; risks: (keyof typeof risks)[] }
type Mission = Omit<Item, 'pending' | 'blocked'> & {
  model?: string; browserUrl?: string; project?: 'web'; projectBuild?: { digest: string }
  activity?: { phase: 'planning' | 'steps' | 'verifying'; startedAt: number; heartbeatAt: number; stepIds: string[]; previews?: Record<string, string> }
  retrying?: { attempt: number; at: number; message: string }; result?: string
  block?: { kind: 'quota' | 'access' | 'recovery'; message: string }
  plan: { version: number; reason: string; nodes: Node[] }[]
  steps: Record<string, { state: StepState; output?: string; error?: string }>
  decisions: { id: string; stepId: string; version: number; choice?: string; expiresAt: number; question?: string; actionSummary?: string }[]
  chat: { role: 'user' | 'assistant'; text: string }[]
  events: { id: number }[]
}
type Starter = { label: string; goal: string; project?: Mission['project']; automation?: boolean }
const starters: Starter[] = [
  { label: 'Un encargo', goal: 'Ayúdame a preparar un plan claro para conseguir este objetivo: ' },
  { label: 'Una web', goal: 'Diseña una página web estática para presentar mi proyecto. Propón su estructura y contenido.', project: 'web' },
  { label: 'Una tabla', goal: 'Compara estas opciones en una tabla y termina con una recomendación: ' },
  { label: 'Una vigilancia', goal: 'Vigila una web y avísame cuando cambie.', automation: true },
]
const formats = ['Texto', 'Tabla', 'Gráfico', 'Misión', 'Diseño', 'Web'] as const

function LocalAgenda({ pending, runningCount, missionCount, agenda, rules, navigate }: {
  pending: number; runningCount: number; missionCount: number; agenda: Agenda; rules: Rule[]
  navigate(page: 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'): void
}) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const dateLabel = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
  const dayCount = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const offset = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7
  const calendar = Array.from({ length: Math.ceil((offset + dayCount) / 7) * 7 }, (_, index) => index - offset + 1)
  const activeRules = rules.filter(rule => rule.active)
  const scheduled = agenda.next.length
  const time = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const status = pending ? 'Esperando tu decisión' : runningCount ? `${runningCount} en curso` : 'Todo al día'
  return <aside className="nx-home-rail" aria-label="Agenda y hora local">
    <section className="nx-rail-card nx-agenda">
      <h2>Agenda</h2>
      <a className={pending ? 'is-pending' : ''} href="#atencion" onClick={() => navigate('atencion')}><span>Necesita tu atención</span><strong className={pending ? 'is-amber' : ''}>{pending}</strong><ChevronRight size={16} /></a>
      <a href="#automatizaciones" onClick={() => navigate('automatizaciones')}><span>Programadas</span><strong>{scheduled}</strong><ChevronRight size={16} /></a>
      <a href="#mision" onClick={() => navigate('mision')}><span>Todas las misiones</span><strong>{missionCount}</strong><ChevronRight size={16} /></a>
    </section>
    <section className="nx-rail-card nx-clock" aria-label="Hora local">
      <h2>Hora local</h2>
      <div className="nx-clock-face" aria-hidden="true"><span className="nx-clock-hour" style={{ transform: `rotate(${((now.getHours() % 12) + now.getMinutes() / 60) * 30}deg)` }} />
        <span className="nx-clock-minute" style={{ transform: `rotate(${now.getMinutes() * 6}deg)` }} /><i /></div>
      <time dateTime={now.toISOString()}>{time}</time><small>{dateLabel}</small>
    </section>
    <section className="nx-rail-card nx-calendar">
      <h2>{now.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}</h2>
      <div className="nx-calendar-grid" role="group" aria-label="Calendario del mes">
        {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((day, index) => <span aria-hidden="true" key={day + index}>{day}</span>)}
        {calendar.map((day, index) => day > 0 && day <= dayCount
          ? <span aria-current={day === now.getDate() ? 'date' : undefined} aria-label={`${day} de ${now.toLocaleDateString('es-ES', { month: 'long' })}`} key={index}>{day}</span>
          : <span aria-hidden="true" key={index} />)}
      </div>
      <div className="nx-schedules">
        <h3>Horarios activos <span className="nx-count">{activeRules.length}</span></h3>
        {activeRules.length ? activeRules.slice(0, 3).map(rule => <button key={rule.id} onClick={() => navigate('automatizaciones')}>
          <strong>{rule.title}</strong><small>{rule.trigger.kind === 'schedule' ? `Cada ${rule.trigger.everyMinutes} min` : rule.trigger.kind === 'monitor' ? 'Monitor activo' : 'Webhook activo'}</small>
        </button>) : <p className="nx-empty">No hay horarios activos.</p>}
      </div>
    </section>
  </aside>
}

function HomeGreeting({ pending, runningCount }: { pending: number; runningCount: number }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches'
  const date = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })
  const status = pending ? 'Esperando tu decisión' : runningCount ? `${runningCount} en curso` : 'Todo al día'
  return <header className="nx-greeting">
    <OrbGlyph large animated />
    <div><p className="nx-date-line">{date.charAt(0).toUpperCase() + date.slice(1)} <span className="nx-date-status">· {status}</span></p>
      <h1><span className="nx-greeting-hello">{greeting}</span><span className="nx-greeting-rest">. ¿Qué quieres conseguir?</span></h1>
      <p className="nx-mobile-status">{status}</p></div>
  </header>
}

function OrbGlyph({ large = false, animated = false }: { large?: boolean; animated?: boolean }) {
  const angles = [-60, 0, 60]
  return <svg className={'nx-orb' + (large ? ' nx-orb-large' : '') + (animated ? ' is-animated' : '')}
    viewBox="0 0 40 40" aria-hidden="true" focusable="false">
    {angles.map((tilt, orbit) => {
      const rotation = tilt * Math.PI / 180
      return <g key={tilt} className="nx-orbit">
        {Array.from({ length: 22 }, (_, index) => {
          const angle = index / 22 * Math.PI * 2
          const x = Math.cos(angle) * 15
          const y = Math.sin(angle) * 4.8
          return <circle key={index} cx={20 + x * Math.cos(rotation) - y * Math.sin(rotation)}
            cy={20 + x * Math.sin(rotation) + y * Math.cos(rotation)} r={index % 4 === 0 ? 1.45 : 1.05} />
        })}
        {orbit === 1 && <circle cx="20" cy="20" r="2.2" />}
      </g>
    })}
  </svg>
}

function LivePageHeader({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return <header className="nx-page-header">
    <p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p>{subtitle}</p>{action}
  </header>
}

const ownerAccessEvent = 'nexo-owner-access-required'
const ownerAccessMessage = 'Se requiere tu identidad verificada (IAP). Vuelve a iniciar sesión.'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/v1/' + path, { ...init, cache: 'no-store' })
  const isJson = response.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await response.json() as { error?: string } : undefined
  const ownerRequired = response.status === 401 || response.status === 403 &&
    data?.error === 'Se requiere la identidad verificada del titular.'
  if (ownerRequired) {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(ownerAccessEvent))
    throw new Error(ownerAccessMessage)
  }
  if (!isJson) throw new Error('No se pudo conectar con Nexo.')
  if (!response.ok) throw new Error(data?.error ?? 'No se pudo completar la operación.')
  return data as T
}
function post<T>(path: string, data: unknown, extra?: Record<string, string>) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', ...extra } })
}
function running(state: MissionState) { return ['queued', 'running', 'waiting'].includes(state) }
function stepState(node: Node, mission: Mission) { return mission.steps[node.id]?.state ?? 'queued' }
function missionStatus(item: Pick<Item, 'state'>) { return labels[item.state] }
function subagentStatus(node: Node, mission: Mission) { return stepLabels[stepState(node, mission)] }
function activeNodes(mission?: Mission) { return mission?.plan.at(-1)?.nodes ?? [] }
function currentOutput(node: Node, mission: Mission) {
  return mission.steps[node.id]?.output ?? mission.activity?.previews?.[node.id] ?? ''
}
function statusClass(state: string) {
  if (['queued', 'running'].includes(state)) return 'is-active'
  if (state === 'waiting' || state === 'blocked') return 'is-waiting'
  if (state === 'done' || state === 'completed') return 'is-done'
  return 'is-failed'
}

function AttentionDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  return <div className="nx-attention-description">
    <p className={expanded ? 'is-expanded' : undefined}>{text}</p>
    {text.length > 120 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Ver menos' : 'Ver más'}
    </button>}
  </div>
}

export function Connected() {
  const [ownerAccess, setOwnerAccess] = useState<boolean>()
  const [mode, setMode] = useState<'loading' | 'unavailable' | 'live'>('loading')
  useEffect(() => {
    if (mode !== 'loading') return
    const controller = new AbortController()
    request<{ service: string; ownerAccess?: boolean }>('health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(result => { setOwnerAccess(result.ownerAccess); setMode(result.service === 'nexo' ? 'live' : 'unavailable') })
      .catch(() => { if (!controller.signal.aborted) setMode('unavailable') })
    return () => controller.abort()
  }, [mode])
  if (mode === 'loading') return <div className="content" role="status">Abriendo Nexo…</div>
  if (mode === 'unavailable') return <main className="content"><section className="surface stack" role="alert">
    <h1>No podemos conectar con Nexo</h1><p>Comprueba tu conexión y vuelve a intentarlo. No se ha enviado ningún encargo.</p>
    <button className="button primary" onClick={() => setMode('loading')}>Reintentar conexión</button>
  </section></main>
  return <Live ownerAccess={ownerAccess} />
}

function LiveSidebar({ page, navigate, startNew, items, claude, attentionCount, automationCount, missionOpen }: {
  page: string; navigate(page: 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'): void
  items: Item[]; startNew(): void; claude: ClaudeStatus; attentionCount: number; automationCount: number; missionOpen: boolean
}) {
  const nav = [
    { id: 'inicio', title: 'Inicio', icon: 'home' as const },
    { id: 'mision', title: 'Misiones', icon: 'mission' as const, count: items.length },
    { id: 'atencion', title: 'Necesita tu atención', icon: 'attention' as const, count: attentionCount, amber: true },
    { id: 'automatizaciones', title: 'Automatizaciones', icon: 'automation' as const, count: automationCount },
    { id: 'actividad', title: 'Actividad', icon: 'activity' as const },
    { id: 'ajustes', title: 'Ajustes', icon: 'settings' as const },
  ]
  return <div className="nx-sidebar">
    {missionOpen ? <>
      <a href="#inicio" className="nx-rail-brand" aria-label="Nexo, Inicio" onClick={() => navigate('inicio')}><OrbGlyph /></a>
      <button type="button" className="nx-rail-new" aria-label="Nueva misión" title="Nueva misión" onClick={startNew}><Plus size={19} /></button>
      <nav className="nx-icon-nav" aria-label="Navegación principal">
        {nav.map(item => <a href={'#' + item.id} key={item.id} aria-label={item.title} title={item.title}
          aria-current={page === item.id ? 'page' : undefined} onClick={() => navigate(item.id as 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes')}>
          <Glyph name={item.icon} size={18} />
        </a>)}
      </nav>
      <a href="#ajustes" className="nx-rail-account" aria-label={claude.state === 'connected' ? 'Claude conectado' : 'Conectar Claude'} onClick={() => navigate('ajustes')}>
        <span className={'nx-dot ' + (claude.state === 'connected' ? 'is-done' : '')} aria-hidden="true" />
      </a>
    </> : <>
      <a href="#inicio" className="nx-brand" onClick={() => navigate('inicio')}><OrbGlyph /><span><strong>Nexo</strong><small>Nexo de operaciones</small></span></a>
      <button type="button" className="button primary nx-new" onClick={startNew}><Plus size={17} /> Nueva misión</button>
      <nav className="nx-primary-nav" aria-label="Navegación principal">
        {nav.map(item => <a href={'#' + item.id} key={item.id} aria-current={page === item.id ? 'page' : undefined}
          onClick={() => navigate(item.id as 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes')}>
          <Glyph name={item.icon} size={17} /><span>{item.title}</span>{item.count !== undefined && <strong className={'nx-count ' + (item.amber && attentionCount ? 'is-amber' : '')}>{item.count}</strong>}
        </a>)}
      </nav>
      <a href="#ajustes" className="nx-claude-status" aria-label={claude.state === 'connected' ? 'Claude conectado. Abrir Ajustes' : 'Conectar Claude en Ajustes'}
        onClick={() => navigate('ajustes')}><span className={'nx-dot ' + (claude.state === 'connected' ? 'is-done' : '')} aria-hidden="true" />
        <span>{claude.state === 'connected' ? 'Claude · Conectado' : 'Conectar Claude'}</span><ArrowRight size={15} aria-hidden="true" /></a>
    </>}
    <nav className="nx-mobile-nav" aria-label="Navegación móvil">
      <a href="#inicio" aria-current={page === 'inicio' ? 'page' : undefined} onClick={() => navigate('inicio')}><Glyph name="home" size={18} /><span>Inicio</span></a>
      <a href="#mision" aria-current={page === 'mision' ? 'page' : undefined} onClick={() => navigate('mision')}><List size={18} /><span>Misiones</span></a>
      <a href="#atencion" aria-current={page === 'atencion' ? 'page' : undefined} onClick={() => navigate('atencion')}><TriangleAlert size={18} /><span>Atención</span>{attentionCount > 0 && <small>{attentionCount}</small>}</a>
      <details className={'nx-mobile-more' + (['automatizaciones', 'actividad', 'ajustes'].includes(page) ? ' is-current' : '')}><summary><Ellipsis size={18} /><span>Más</span></summary>
        <div onClick={event => event.currentTarget.closest('details')?.removeAttribute('open')}><a href="#automatizaciones" onClick={() => navigate('automatizaciones')}>Automatizaciones</a>
          <a href="#actividad" onClick={() => navigate('actividad')}>Actividad</a><a href="#ajustes" onClick={() => navigate('ajustes')}>Ajustes</a></div>
      </details>
    </nav>
  </div>
}

function LiveMissionList({ items, selected, mission, child, openMission, openChild }: {
  items: Item[]; selected: string; mission?: Mission; child: string
  openMission(id: string): void; openChild(id: string): void
}) {
  const nodes = activeNodes(mission)
  const selectedItem = items.find(item => item.id === selected) ?? (mission?.id === selected ? mission : undefined)
  const doneItems = items.filter(item => item.state === 'completed' && item.id !== selectedItem?.id)
  return <div className="nx-mission-list">
    <header><h2>Misiones</h2><span className="nx-count">{items.length}</span></header>
    <div className="nx-mission-cards">{items.filter(item => running(item.state) || item.id === selectedItem?.id).map(item =>
      <article className={'nx-mission-card' + (item.id === selectedItem?.id ? ' is-selected' : '')} key={item.id}>
        <button aria-current={item.id === selected ? 'page' : undefined} onClick={() => openMission(item.id)}>
          <span className="eyebrow">Misión con agentes</span><strong>{missionTitle(item.goal)}</strong><span className={'nx-status-pill ' + statusClass(item.state)}>{missionStatus(item)}</span>
        </button>
        {item.id === selected && nodes.length > 0 && <ul>{nodes.map(node =>
          <li key={node.id}><button aria-current={node.id === child ? 'page' : undefined} onClick={() => openChild(node.id)}>
            <span className={'nx-dot ' + statusClass(stepState(node, mission!))} aria-hidden="true" /><span>{node.title}</span><small>{subagentStatus(node, mission!)}</small>
          </button></li>)}</ul>}
      </article>)}</div>
    <details className="nx-mission-done">
      <summary>Hechas <span className="nx-count">{doneItems.length}</span></summary>
      {doneItems.map(item =>
        <button key={item.id} onClick={() => openMission(item.id)}><strong>{missionTitle(item.goal)}</strong><span className={'nx-status-pill ' + statusClass(item.state)}>{missionStatus(item)}</span></button>)}
    </details>
  </div>
}

function Live({ ownerAccess }: { ownerAccess?: boolean }) {
  const missionView = useRef<HTMLElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  const { page, navigate } = usePage()
  const [items, setItems] = useState<Item[]>([])
  const [attentionDetails, setAttentionDetails] = useState<Record<string, Mission>>({})
  const [selected, setSelected] = useState('')
  const [mission, setMission] = useState<Mission>()
  const [child, setChild] = useState('')
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  const [claude, setClaude] = useState<ClaudeStatus>({ state: 'disconnected', available: false, restricted: ownerAccess === false })
  const [restricted, setRestricted] = useState(ownerAccess === false)
  const [models, setModels] = useState<ModelCatalog>()
  const [selectedModel, setSelectedModel] = useState(() => {
    try { return window.localStorage.getItem('nexo.defaultModel') ?? '' } catch { return '' }
  })
  const [rules, setRules] = useState<Rule[]>([])
  const [agenda, setAgenda] = useState<Agenda>({ next: [], recent: [], pendingEmail: [] })
  const [browserAvailable, setBrowserAvailable] = useState(false)
  const [canvasAvailable, setCanvasAvailable] = useState(false)
  const [goal, setGoal] = useState('')
  const [format, setFormat] = useState<(typeof formats)[number] | ''>('')
  const [automationGoal, setAutomationGoal] = useState('')
  const [question, setQuestion] = useState('')
  const [recipe, setRecipe] = useState('')
  const [project, setProject] = useState<Mission['project']>()
  const [browserUrl, setBrowserUrl] = useState('')
  const [fallback, setFallback] = useState('')
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ownerAuthRequired, setOwnerAuthRequired] = useState(ownerAccess === false)
  const attentionIds = items.filter(item => item.pending > 0 || item.blocked).map(item => item.id).join(',')

  useLayoutEffect(() => {
    const view = missionView.current
    const form = composer.current
    if (!view || !form) return
    const measure = () => view.style.setProperty('--nx-composer-height', `${form.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(form)
    return () => observer.disconnect()
  }, [page, mission?.id, child])

  useEffect(() => { setRestricted(ownerAccess === false) }, [ownerAccess])
  useEffect(() => {
    const requireOwner = () => setOwnerAuthRequired(true)
    window.addEventListener(ownerAccessEvent, requireOwner)
    if (ownerAccess === false) requireOwner()
    return () => window.removeEventListener(ownerAccessEvent, requireOwner)
  }, [ownerAccess])
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const update = () => setMobileLayout(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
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
    try {
      if (selectedModel) window.localStorage.setItem('nexo.defaultModel', selectedModel)
    } catch { return }
  }, [selectedModel])
  useEffect(() => {
    if (!selected) { setMission(undefined); return }
    let active = true
    const load = () => { void request<Mission>('missions/' + selected).then(next => {
      if (!active) return
      setMission(current => mergeSnapshot(current, next))
      setItems(current => current.map(item => item.id === next.id
        ? { ...item, goal: next.goal, state: next.state, ...missionAttention(next), createdAt: next.createdAt }
        : item))
    }).catch(() => {}) }
    load()
    const timer = window.setInterval(load, 1200)
    return () => { active = false; window.clearInterval(timer) }
  }, [selected])
  useEffect(() => {
    let active = true
    const ids = attentionIds.split(',').filter(Boolean)
    void Promise.all(ids.map(id => request<Mission>('missions/' + id).catch(() => undefined))).then(results => {
      if (!active) return
      const next = Object.fromEntries(results.filter((value): value is Mission => !!value).map(value => [value.id, value]))
      setAttentionDetails(current => ({ ...current, ...next }))
    })
    return () => { active = false }
  }, [attentionIds])

  function startNew() {
    setSelected(''); setMission(undefined); setChild(''); setGoal(''); setQuestion(''); setProject(undefined); setError('')
    navigate('inicio')
    requestAnimationFrame(() => document.getElementById('goal')?.focus())
  }
  async function openMission(id: string) {
    setSelected(id); setMission(undefined); setChild(''); setQuestion(''); navigate('mision')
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
    const formatInstruction: Record<(typeof formats)[number], string> = {
      Texto: '',
      Tabla: 'Entrega el resultado en una tabla Markdown completa.',
      Gráfico: 'Incluye un gráfico de datos claro en el resultado.',
      Misión: 'Organiza el trabajo en pasos concretos y entrega un resultado completo.',
      Diseño: 'Prepara un diseño claro y una vista previa visual del resultado.',
      Web: 'Entrega una web estática completa y comprobable.',
    }
    const objective = [format ? formatInstruction[format] : '', goal.trim()].filter(Boolean).join('\n\n')
    if (!objective || busy || !selectedModel) return
    void perform(async () => {
      const next = await post<Mission>('missions', {
        goal: objective, model: selectedModel,
        ...(format === 'Web' || project ? { project: 'web' as const } : {}),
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
  function resolveAttention(detail: Mission, decision: Mission['decisions'][number], choice: 'approve' | 'reject') {
    void perform(async () => {
      const next = await post<Mission>('decisions/' + decision.id + '/resolve', { version: decision.version, choice })
      setAttentionDetails(current => ({ ...current, [detail.id]: next }))
      setItems(current => current.map(item => item.id === detail.id ? { ...item, state: next.state, ...missionAttention(next) } : item))
    })
  }
  function resolveEmail(id: string, choice: 'approve' | 'reject') {
    void perform(async () => { await post('agenda/' + id + '/email', { choice }) })
  }
  const pending = items.filter(item => item.pending > 0 || item.blocked)
  const attentionCount = sumAttentionCount(items, agenda.pendingEmail.length)
  const activeItems = items.filter(item => running(item.state))
  const availableModels = models?.models.filter(model => model.available) ?? []
  const modelPlaceholder = ownerAuthRequired ? 'Identidad requerida' : models ? 'No hay modelos disponibles' : 'Cargando modelos…'
  const selectedModelInfo = models?.models.find(model => model.id === selectedModel)
  const nodes = activeNodes(mission)
  const completedNodes = nodes.filter(node => mission?.steps[node.id]?.state === 'done').length
  const progress = nodes.length ? Math.round(completedNodes / nodes.length * 100) : 0
  const selectedNode = nodes.find(node => node.id === child)
  const output = mission?.result ?? (mission ? Object.values(mission.steps).flatMap(step => step.output ? [step.output] : []).at(-1) : undefined)
  const chatHtml = mission?.chat.slice().reverse().filter(message => message.role === 'assistant')
    .map(message => extractHtmlDocument(message.text)).find((html): html is string => !!html)
  const outputHtml = (output ? extractHtmlDocument(output) : undefined) ?? chatHtml

  const missionOpen = page === 'mision' && !!selected
  const sidebar = <LiveSidebar page={page} navigate={navigate} items={items} startNew={startNew} claude={claude}
    attentionCount={attentionCount} automationCount={rules.length} missionOpen={missionOpen} />
  const missionList = missionOpen && <LiveMissionList items={items} selected={selected} mission={mission} child={child}
    openMission={id => void openMission(id)} openChild={openChild} />
  return <AppShell page={page} navigate={navigate} pending={attentionCount} startNew={startNew} liveSidebar={sidebar}
    missionList={missionList} missionOpen={missionOpen} tools={selectedNode ? <span className="nx-top-context">Subagente</span> : undefined}>
    {error && error !== ownerAccessMessage && <p className="callout" role="alert">{error}</p>}
    {ownerAuthRequired && <p className="callout" role="alert">{ownerAccessMessage}</p>}
    {page === 'inicio' && <div className="nx-home">
      <div className="nx-home-main">
        <HomeGreeting pending={attentionCount} runningCount={activeItems.length} />
        <form className="nx-composer" onSubmit={launch}>
          <label htmlFor="goal" className="sr-only">¿Qué quieres conseguir?</label>
          <textarea id="goal" rows={1} maxLength={!format || format === 'Texto' ? 900 : 780} value={goal} onChange={event => setGoal(event.target.value)}
            onKeyDown={sendKey} placeholder={mobileLayout ? '¿Qué quieres conseguir?' : 'Pregunta, pide un diseño o encarga una web…'} required />
          <div className="nx-composer-footer">
            <label className="nx-model-inline">Modelo<select aria-label="Modelo" value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
              {!availableModels.length && <option value={selectedModel}>{modelPlaceholder}</option>}
              {availableModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
            </select></label>
            <button type="submit" className="button primary nx-send" disabled={busy || !goal.trim() || !selectedModel || !selectedModelInfo?.available}>
              Iniciar misión <span className="nx-send-label" aria-hidden="true">↵</span><ArrowUp className="nx-send-mobile" size={17} aria-hidden="true" />
            </button>
          </div>
        </form>
        <div className="nx-extra-controls">
          <div className="nx-options" id="nx-extra-options" hidden={!more}>
            <label className="nx-model-mobile">Modelo<select aria-label="Modelo" value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
              {!availableModels.length && <option value={selectedModel}>{modelPlaceholder}</option>}
              {availableModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
            </select></label>
            <label>Receta<select value={recipe} onChange={event => setRecipe(event.target.value)}>
              <option value="">Sin receta</option><option value="review-brief">Revisar un informe</option>
            </select></label>
            {browserAvailable && <label>URL del operador (opcional)<input type="url" maxLength={800} value={browserUrl} onChange={event => setBrowserUrl(event.target.value)} placeholder="https://…" /></label>}
            {selectedModel === 'claude' && <label>Límite de respaldo Gemini (¢ USD)<input type="number" min={10} max={10000} step={10} value={fallback} onChange={event => setFallback(event.target.value)} placeholder="Sin respaldo" /></label>}
          </div>
        </div>
        <div className="nx-format-row">
          <div className="nx-format-chips" role="group" aria-label="Formato de la misión">
            <span className="nx-format-label">Prueba un tipo de resultado</span>
            {formats.filter(value => value !== 'Diseño' || canvasAvailable).map(value =>
              <button type="button" key={value} aria-pressed={format === value} onClick={() => { setFormat(value); setProject(value === 'Web' ? 'web' : undefined) }}>{value}</button>)}
          </div>
          <button type="button" className="nx-more nx-more-mobile" aria-expanded={more} aria-controls="nx-extra-options" onClick={() => setMore(value => !value)}>
            <ChevronDown size={14} aria-hidden="true" /> Más opciones
          </button>
        </div>
        <div className="nx-suggestions" aria-label="Ideas para empezar">
          {starters.filter(starter => !starter.automation).slice(0, 3).map(starter => <button type="button" key={starter.label} onClick={() => {
            if (starter.automation) { setAutomationGoal(starter.goal); navigate('automatizaciones'); return }
            setFormat(starter.project ? 'Web' : 'Texto'); setGoal(starter.goal); setProject(starter.project)
            requestAnimationFrame(() => document.getElementById('goal')?.focus())
          }}>{starter.label}</button>)}
        </div>
        {claude.state !== 'connected' && <section className="nx-setup-banner" aria-label="Configura tu asistente">
          <OrbGlyph />
          <div><h2>Deja listo tu asistente</h2><p>Conecta Claude para usarlo en tus misiones.</p></div>
          <button type="button" className="button primary" onClick={() => navigate('ajustes')}>Configurar mi asistente</button>
        </section>}
        <div className="nx-home-stats" aria-label="Resumen de agenda">
          <a className={attentionCount ? 'is-amber' : ''} href="#atencion" onClick={() => navigate('atencion')}><span>Necesita tu atención</span><strong>{attentionCount}</strong></a>
          <a href="#automatizaciones" onClick={() => navigate('automatizaciones')}><span>Programadas</span><strong>{agenda.next.length}</strong></a>
        </div>
        <section className="nx-home-recent" aria-labelledby="nx-recent-title">
          <header><h2 id="nx-recent-title">Misiones recientes</h2><a href="#mision" onClick={() => navigate('mision')}>Ver todas · {items.length}</a></header>
          {items.length ? <div className="nx-home-cards">{items.slice(0, 5).map(item => <button className="nx-home-card" key={item.id} onClick={() => void openMission(item.id)}>
            <span className="eyebrow">Misión con agentes</span><span className={'nx-status-pill ' + statusClass(item.state)}>{item.pending ? 'Te necesita' : missionStatus(item)}</span>
            <strong>{missionTitle(item.goal)}</strong><small>{running(item.state) ? 'Responde en línea' : item.createdAt ? new Date(item.createdAt).toLocaleDateString('es-ES') : 'Resultado listo'}</small>
          </button>)}</div> : <p className="nx-empty">Tus misiones aparecerán aquí.</p>}
        </section>
      </div>
      <LocalAgenda pending={attentionCount} runningCount={activeItems.length} missionCount={items.length} agenda={agenda} rules={rules} navigate={navigate} />
    </div>}
    {page === 'mision' && !selected && <section className="nx-list-page">
      <LivePageHeader eyebrow="MISIONES" title="Misiones" subtitle="Sigue el estado de tus encargos y sus resultados." />
      <div className="nx-list-stats"><span>{items.length} misiones</span><span>{activeItems.length} en curso</span></div>
      {items.length ? items.map(item => <button className="nx-list-mission" key={item.id} onClick={() => void openMission(item.id)}>
        <span className={'nx-dot ' + (running(item.state) ? 'is-active' : statusClass(item.state))} aria-hidden="true" />
        <span><strong>{missionTitle(item.goal)}</strong><small>{item.pending ? 'Necesita tu atención' : missionStatus(item)}</small></span>
        <ArrowRight size={17} aria-hidden="true" />
      </button>) : <p className="nx-empty">Todavía no hay misiones.</p>}
    </section>}
    {page === 'mision' && selected && <section className="nx-mission-view" ref={missionView}>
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
        <header className="nx-mission-heading">
          <button className="nx-mission-back" aria-label="Volver a Misiones" onClick={() => { setSelected(''); setChild(''); navigate('mision') }}>‹</button>
          <OrbGlyph /><div><span className="eyebrow">MISIÓN</span><h1>{missionTitle(mission.goal)}</h1><p>Respuesta en línea</p></div>
          <span className={'nx-status-pill ' + statusClass(mission.state)}>{missionStatus(mission)}</span>
        </header>
        {mission.retrying && <p className="nx-retry-message" role="status">{mission.retrying.message}</p>}
        {mission.block && <section className="surface stack" aria-label="La misión necesita tu atención"><h2>La misión necesita tu atención</h2><p>{mission.block.message}</p>
          <button className="button primary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/retry', {})))}>Reanudar misión</button></section>}
        {mission.projectBuild && !restricted && <LiveProject key={mission.projectBuild.digest} id={mission.id} digest={mission.projectBuild.digest} updated={mission.events.length} request={request} />}
        {canvasAvailable && !restricted && <LiveCanvas id={mission.id} request={request} post={post} completed={mission.state === 'completed'} project={mission.project === 'web'} />}
        {mission.browserUrl && !restricted && browserAvailable && <LiveBrowser key={mission.id} id={mission.id} post={post} active={running(mission.state)} />}
        {mission.decisions.filter(decision => !decision.choice).map(decision => {
          const node = nodes.find(item => item.id === decision.stepId)
          return <section className="nx-decision" key={decision.id}><span className="eyebrow">Necesita tu atención</span><h2>{node?.title ?? 'Aprobación pendiente'}</h2>
            <p>{node?.instruction}</p><small>Motivo: {node?.risks.map(risk => risks[risk]).join(', ') || 'Acción pendiente'}</small>
            <div className="card-top"><button className="button primary" disabled={busy} onClick={() => resolve(decision, 'approve')}>Aprobar</button>
              <button className="button secondary" disabled={busy} onClick={() => resolve(decision, 'reject')}>Rechazar</button></div>
          </section>
        })}
        <div className="nx-chat-thread" aria-label="Conversación de la misión">
          {mission.chat.filter(message => message.role === 'user').map((message, index) =>
            <article className="nx-user-bubble" key={index}><span>Tú</span><p>{removeHtmlDocumentFence(message.text)}</p></article>)}
          <article className="nx-nexo-reply"><span>Nexo</span>
            {outputHtml && <HtmlPreview html={outputHtml} title="Vista previa del resultado web" />}
            <section className="nx-plan" aria-label="Plan de la misión">
              <header><strong>{nodes.length ? `PLAN V${mission.plan.at(-1)?.version ?? 1} · ${completedNodes} DE ${nodes.length}` : 'Preparando el plan…'}</strong>
                {nodes.length > 0 && <span>{progress}%</span>}</header>
              {nodes.length > 0 && <div className="nx-plan-progress" role="progressbar" aria-label="Progreso de la misión" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
              <div className="nx-plan-list">{nodes.map(node => <button className="nx-plan-step" key={node.id} onClick={() => openChild(node.id)}>
                <span className={'nx-dot ' + statusClass(stepState(node, mission))} aria-hidden="true" />
                <span className="nx-plan-copy"><strong>{node.title}</strong><small>{node.instruction}</small></span>
                <span className="nx-step-progress" aria-label={stepState(node, mission) === 'done' ? '100%' : stepState(node, mission) === 'running' ? '50%' : '0%'}><span style={{ width: stepState(node, mission) === 'done' ? '100%' : stepState(node, mission) === 'running' ? '50%' : '0%' }} /></span>
                <span className={'nx-status-pill ' + statusClass(stepState(node, mission))}>{subagentStatus(node, mission)}</span>
              </button>)}</div>
            </section>
          </article>
          {mission.state === 'completed' && <p className="nx-outcome">✓ Resultado preparado y guardado en la misión</p>}
          {output && <section className="nx-result" aria-labelledby="nx-result-title"><span className="eyebrow">ENTREGA</span><h2 id="nx-result-title">Salida</h2>
            <p className="live-text">{outputHtml ? 'Vista web lista para revisar.' : removeHtmlDocumentFence(output)}</p>
            <div className="nx-result-actions">
              <button className="button secondary compact" onClick={() => {
                const url = URL.createObjectURL(new Blob([output], { type: 'text/plain;charset=utf-8' }))
                const link = document.createElement('a'); link.href = url; link.download = 'resultado.txt'; link.click(); URL.revokeObjectURL(url)
              }}>Descargar</button>
              <button className="button secondary compact" onClick={() => {
                const escaped = output.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
                const url = URL.createObjectURL(new Blob([`<!doctype html><meta charset="utf-8"><pre>${escaped}</pre>`], { type: 'text/html' }))
                window.open(url, '_blank', 'noopener')
              }}>Abrir como documento</button>
              <button className="button secondary compact" onClick={() => void navigator.clipboard?.writeText(output)}>Copiar</button>
            </div>
            <button className="button secondary compact" onClick={() => setQuestion('Crea una vista web a partir de esta salida.')}>Crear una vista web</button>
          </section>}
        </div>
        <form className="nx-followup" onSubmit={send} ref={composer}>
          <label className="sr-only" htmlFor="mission-message">Nuevo encargo o pregunta</label>
          <textarea id="mission-message" rows={1} maxLength={900} placeholder="Nuevo encargo o pregunta…" value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={sendKey} />
          <button className="nx-followup-send" aria-label="Enviar" disabled={busy || !question.trim()}><ArrowUp size={18} /></button>
        </form>
        {running(mission.state) && <button className="button secondary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/cancel', {})))}>Cancelar misión</button>}
        {mission.state === 'failed' && <button className="button primary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/retry', {})))}>Reintentar misión</button>}
      </>}
    </section>}
    {page === 'ajustes' && <div className="nx-settings">
      <LivePageHeader eyebrow="PREFERENCIAS" title="Ajustes" subtitle="Modelos, cuenta y permisos de Nexo." />
      <section className="surface nx-claude-card" aria-labelledby="nx-claude-title"><div>
        <h2 id="nx-claude-title">Cuenta de Claude</h2><span className={'nx-status-pill ' + (claude.state === 'connected' ? 'is-done' : '')}>{{
          disconnected: 'Desconectada', connecting: 'Conectando', connected: 'Conectada', expired: 'Caducada', quota_exhausted: 'Cuota agotada',
        }[claude.state]}</span>
        <p>Inicia sesión con Claude y pega el código de verificación.</p></div><LiveClaude compact status={claude} setStatus={setClaude} post={post} />
      </section>
      <section className="surface stack nx-default-model" aria-labelledby="nx-default-model-title">
        <h2 id="nx-default-model-title">Modelo predeterminado</h2>
        <div className="nx-model-tiles">
          {models?.models.find(model => model.id === 'claude') && <button type="button" aria-pressed={selectedModel === 'claude'}
            disabled={!models.models.find(model => model.id === 'claude')?.available} onClick={() => setSelectedModel('claude')}>
            <span>Claude (tu cuenta)</span><small>{models.models.find(model => model.id === 'claude')?.available ? 'Disponible' : 'Conecta tu cuenta para usarlo'}</small>
          </button>}
          {availableModels.filter(model => model.provider === 'vertex').map(model => <button type="button" key={model.id} aria-pressed={selectedModel === model.id}
            onClick={() => setSelectedModel(model.id)}><span>{model.label}</span>{selectedModel === model.id && <small>Seleccionado</small>}</button>)}
        </div>
      </section>
      <section className="surface stack" aria-labelledby="nx-models-title"><h2 id="nx-models-title">Modelos en Vertex AI</h2>
        <p>La disponibilidad se comprueba con una consulta breve a Vertex AI. Claude usa la cuenta conectada mediante el worker oficial; solo se pueden elegir modelos disponibles.</p>
        <ul className="nx-model-list">{availableModels.filter(model => model.provider === 'vertex').map(model => <li key={model.id}><span className="nx-model-state available" aria-hidden="true" />
          <div><strong>{model.label}</strong><small>Disponible</small></div><span className="nx-status-pill is-done">Disponible</span></li>)}</ul>
        {models && <details className="nx-unavailable-models"><summary>No disponibles ({models.models.filter(model => model.provider === 'vertex' && !model.available).length})</summary>
          <ul className="nx-model-list">{models.models.filter(model => model.provider === 'vertex' && !model.available).map(model => <li key={model.id}>
            <div><strong>{model.label}</strong><small>{model.reason ?? 'No disponible en este entorno'}</small></div><span className="nx-status-pill">No disponible</span></li>)}</ul>
        </details>}
      </section>
      <section className="surface stack" aria-labelledby="nx-permissions-title"><h2 id="nx-permissions-title">Permisos y capacidades</h2>
        {restricted && <p className="callout">Algunas capacidades requieren acceso de propietario.</p>}
        <ul className="nx-capabilities"><li>Navegador: {browserAvailable && !restricted ? 'disponible para sitios autorizados' : 'no habilitado para esta sesión'}</li>
          <li>Lienzo: {canvasAvailable && !restricted ? 'disponible en privado' : 'no disponible'}</li>
          <li>Los envíos externos requieren una aprobación explícita antes de ejecutarse.</li></ul>
      </section>
    </div>}
    {page === 'automatizaciones' && <div className="nx-automation-page"><LivePageHeader eyebrow="PROACTIVIDAD" title="Automatizaciones" subtitle="Define qué debe hacer Nexo cuando se active un disparador." />
      <LiveAutomations rules={rules} runs={agenda.recent} post={post} perform={action => { void perform(action) }} busy={busy} prefillGoal={automationGoal} /></div>}
    {page === 'actividad' && <div className="nx-activity-page"><LivePageHeader eyebrow="TRAZABILIDAD" title="Actividad" subtitle="Movimientos recientes de tus misiones y automatizaciones." />
      <section className="nx-activity-list" aria-label="Actividad reciente">
        {items.map(item => <article key={item.id}><span className="nx-activity-icon"><Glyph name="mission" size={17} /></span>
          <div><strong>{missionTitle(item.goal)}</strong><small>{item.pending ? 'Necesita una decisión' : missionStatus(item)}</small></div>
          <time>{item.createdAt ? new Date(item.createdAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—'}</time></article>)}
        {agenda.recent.map(run => <article key={run.id}><span className="nx-activity-icon"><Glyph name="automation" size={17} /></span>
          <div><strong>{run.title}</strong><small>{run.state === 'fired' ? 'Disparador ejecutado' : run.state}</small></div>
          <time>{new Date(run.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</time></article>)}
        {!items.length && !agenda.recent.length && <p className="nx-empty">Todavía no hay actividad.</p>}
      </section></div>}
    {page === 'atencion' && <div className="nx-attention-page"><LivePageHeader eyebrow="CONTROL HUMANO" title="Atención" subtitle="Solo lo que requiere tu criterio o tu permiso." />
      <LiveRuns runs={agenda.pendingEmail} attention busy={busy} open={id => void openMission(id)} resolve={resolveEmail} />
      <div className="nx-attention-grid">{pending.flatMap(item => {
        const detail = attentionDetails[item.id]
        const blockedStepId = detail?.activity?.stepIds.at(-1)
        const node = detail?.plan.at(-1)?.nodes.find(value => value.id === blockedStepId) ??
          detail?.plan.at(-1)?.nodes.find(value => detail?.steps[value.id]?.state === 'waiting')
        if (detail?.block) return [<article className="nx-attention-card" key={item.id}>
          <span className="nx-attention-kind is-bloqueo">Bloqueo</span>
          <h2>{attentionCardTitle('Bloqueo', detail.block.message, node?.title)}</h2>
          <AttentionDescription text={attentionCardSummary(detail.block.message, 'Resuelve el bloqueo para reanudar la misión.')} />
          <small className="nx-attention-meta">{missionTitle(item.goal)} · {node?.title ?? 'Bloqueo'}</small>
          <div className="nx-attention-actions"><button className="button secondary" onClick={() => void openMission(item.id)}>Ver progreso</button>
            <button className="button primary" disabled={busy} onClick={() => void perform(async () => {
            const next = await post<Mission>('missions/' + item.id + '/retry', {})
            setAttentionDetails(current => ({ ...current, [item.id]: next }))
            setItems(current => current.map(value => value.id === item.id ? { ...value, state: next.state, ...missionAttention(next) } : value))
          })}>Reanudar</button></div>
        </article>]
        const decisions = detail?.decisions.filter(decision => !decision.choice) ?? []
        if (!decisions.length) return [<article className="nx-attention-card" key={item.id} role="status">
          <span className="nx-attention-kind">Decisión</span><h2>{missionTitle(item.goal)}</h2><p>Abriendo los detalles de la decisión…</p>
          <div className="nx-attention-actions"><button className="button secondary" onClick={() => void openMission(item.id)}>Ver progreso</button><button className="button primary" onClick={() => void openMission(item.id)}>Revisar misión</button></div>
        </article>]
        return decisions.map(decision => {
          const node = detail?.plan.at(-1)?.nodes.find(value => value.id === decision.stepId)
          const goal = item.goal.toLocaleLowerCase('es')
          const kind: AttentionCardKind = goal.includes('bloqueo') ? 'Bloqueo' : goal.includes('aprueba') ? 'Aprobación' : 'Decisión'
          const question = decision.question?.trim()
          const actionSummary = decision.actionSummary?.trim()
          const ask = question || actionSummary ||
            detail?.chat.find(message => message.role === 'user')?.text || item.goal
          const summary = actionSummary
            ? question ? actionSummary : attentionCardSummary(actionSummary, node?.instruction || 'Nexo espera una decisión para continuar.')
            : node?.instruction || 'Nexo espera una decisión para continuar.'
          return <article className="nx-attention-card" key={decision.id}>
            <span className={'nx-attention-kind is-' + kind.toLocaleLowerCase('es')}>{kind}</span>
            <h2>{attentionCardTitle(kind, ask, node?.title)}</h2>
            <AttentionDescription text={summary} />
            <small className="nx-attention-meta">{missionTitle(item.goal)} · {node?.title ?? 'Revisar decisión'}</small>
            <div className="nx-attention-actions"><button className="button secondary" disabled={busy} onClick={() => detail && resolveAttention(detail, decision, 'reject')}>Rechazar</button>
              <button className="button primary" disabled={busy} onClick={() => detail && resolveAttention(detail, decision, 'approve')}>Aprobar</button></div>
          </article>
        })
      })}</div>
      <h2 className="nx-attention-section-title">Respondidas · {Object.values(attentionDetails).reduce((sum, value) => sum + value.decisions.filter(decision => !!decision.choice).length, 0)}</h2>
      {!pending.length && !agenda.pendingEmail.length && <p className="nx-empty">No hay nada esperando tu atención.</p>}
    </div>}
  </AppShell>
}
