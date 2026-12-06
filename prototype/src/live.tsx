import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowDown, ArrowRight, ArrowUpRight, ChevronDown, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { AppShell, Heading, HomeAgenda, layoutSpring, usePage } from './app-shell'
import { Agenda as AgendaWidgets } from './agenda'
import { Glyph } from './glyph'
import { LiveRuns, LiveAutomations } from './live-automations'
import type { Agenda, Rule } from './live-automations'
import type { ClaudeStatus } from './live-claude'
import { LiveBrowser } from './live-browser'
import { LiveCanvas } from './live-canvas'
import { LiveProject } from './live-project'
import { PublicationAttention, type PublicationCard } from './live-publication'
import { LiveProjectProgress } from './live-project-progress'
import { projectStatus, type ProjectProgress } from './project-progress'
import { LiveSetup } from './live-setup'
import { LiveConversation, readConversation } from './live-conversation'
import type { Answer, Thread, ThreadItem } from './live-conversation'
import { TemplateList, WebChannel } from './welcome'
import { mergeSnapshot } from './live-sync'
import { outputs } from './mission-plan'

const templates = [
  { name: 'Crear mi web', goal: 'Diseña una página web estática para presentar mi proyecto. Propón su estructura y su contenido.' },
  { name: 'Revisar un informe', goal: 'Ayúdame a revisar un informe. Prepara una lista de comprobación de calidad y claridad.' },
  { name: 'Documentar un proceso', goal: 'Prepara una plantilla breve para documentar un proceso del equipo.' },
]

const states = { queued: 'En cola', running: 'En marcha', waiting: 'En espera', completed: 'Completada', failed: 'Incompleta', cancelled: 'Cancelada', done: 'Hecho', rejected: 'Rechazado' }
const risks = { cost: 'coste', publication: 'publicación', personal_data: 'datos personales', irreversible: 'acción irreversible' }
function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
type Item = { id: string; goal: string; state: keyof typeof states; pending: number; projectProgress?: ProjectProgress }
const missionStatus = ({ state, projectProgress }: Pick<Item, 'state' | 'projectProgress'>) =>
  projectStatus(state, states[state], projectProgress)
type Decision = { id: string; stepId: string; version: number; choice?: string; expiresAt: number }
type Mission = Omit<Item, 'pending'> & {
  browserUrl?: string
  threadId?: string
  project?: 'web'
  projectBuild?: { digest: string; at: number }
  projectRelease?: { active: number }
  execution?: { provider: 'claude' | 'gemini' }
  activity?: { phase: 'planning' | 'steps' | 'verifying'; startedAt: number; heartbeatAt: number; stepIds: string[]; previews?: Record<string, string> }
  retrying?: { attempt: number; at: number; message: string; stepId?: string }
  result?: string
  block?: { kind: 'quota' | 'access' | 'recovery'; message: string; stepId?: string }
  plan: { version: number; reason: string; nodes: { id: string; title: string; instruction: string; dependsOn: string[]; risks: (keyof typeof risks)[] }[] }[]
  steps: Record<string, { state: keyof typeof states; output?: string; error?: string }>
  decisions: Decision[]
  chat: { role: 'user' | 'assistant'; text: string }[]
  events: { id: number }[]
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch('/v1/' + path, { ...init, cache: 'no-store' })
  if (res.status === 401 || res.status === 403) throw new AccessDenied('Esta función requiere acceso de propietario.')
  if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('No se pudo conectar con Nexo.')
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? 'No se pudo completar la operación.')
  return data as T
}
class AccessDenied extends Error {}

function post<T>(path: string, body: unknown, extra?: Record<string, string>) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...extra } })
}

export function Connected({ demo }: { demo: ReactNode }) {
  const [ownerAccess, setOwnerAccess] = useState<boolean>()
  const [imagesAvailable, setImagesAvailable] = useState(false)
  const [mode, setMode] = useState<'loading' | 'demo' | 'live'>(() => new URLSearchParams(location.search).has('demo') || location.protocol === 'file:' ? 'demo' : 'loading')
  useEffect(() => {
    if (mode !== 'loading') return
    const controller = new AbortController()
    request<{ service: string; ownerAccess?: boolean; images?: boolean }>('health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(res => { setOwnerAccess(res.ownerAccess); setImagesAvailable(res.images === true); setMode(res.service === 'nexo' ? 'live' : 'demo') })
      .catch(() => { if (!controller.signal.aborted) setMode('demo') })
    return () => controller.abort()
  }, [mode])
  if (mode === 'loading') return <div className="content" role="status">Abriendo Nexo…</div>
  return mode === 'demo' ? demo : <Live ownerAccess={ownerAccess} imagesAvailable={imagesAvailable} />
}

function Live({ ownerAccess, imagesAvailable }: { ownerAccess?: boolean; imagesAvailable: boolean }) {
  const [thread, setThread] = useState<Thread>()
  const [threads, setThreads] = useState<ThreadItem[]>([])
  const [preview, setPreview] = useState('')
  const [responding, setResponding] = useState(false)
  const [draftingArtifact, setDraftingArtifact] = useState(false)
  const [artifactDraft, setArtifactDraft] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [selected, select] = useState('')
  const [mission, setMission] = useState<Mission>()
  const { page, navigate } = usePage()
  const [clock, setClock] = useState(Date.now)
  const [claude, setClaude] = useState<ClaudeStatus>({ state: 'disconnected', restricted: ownerAccess === false })
  const [restricted, setRestricted] = useState(ownerAccess === false)
  const [provider, setProvider] = useState<'gemini' | 'claude'>('gemini')
  const [fallback, setFallback] = useState('')
  const [rules, setRules] = useState<Rule[]>([])
  const [agenda, setAgenda] = useState<Agenda>({ next: [], recent: [], pendingEmail: [] })
  const [publication, setPublication] = useState<PublicationCard | null>(null)
  const [publicationMessage, setPublicationMessage] = useState('')
  const [goal, setGoal] = useState('')
  const [browserAvailable, setBrowserAvailable] = useState(false)
  const [canvasAvailable, setCanvasAvailable] = useState(false)
  const [browserUrl, setBrowserUrl] = useState('')
  const [question, setQuestion] = useState('')
  const [output, setOutput] = useState<typeof outputs[number]>('Chat')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [stream, setStream] = useState(false)
  const [lastSync, setLastSync] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const update = (next: Mission) => setMission(current => mergeSnapshot(current, next))
  const refresh = (signal?: AbortSignal) => Promise.all([
    request<Item[]>('missions', { signal }).then(setItems),
    request<Agenda>('agenda', { signal }).then(setAgenda),
    request<Rule[]>('automations', { signal }).then(setRules),
  ])
  useEffect(() => {
    if (restricted) return
    const abort = new AbortController()
    const poll = () => void request<PublicationCard | null>('publication/attention', { signal: abort.signal })
      .then(card => { if (!abort.signal.aborted) setPublication(card) }).catch(() => {})
    poll()
    const timer = window.setInterval(poll, 8000)
    return () => { abort.abort(); window.clearInterval(timer) }
  }, [restricted])
  useEffect(() => {
    if (restricted) return
    const abort = new AbortController()
    const failed = (reason: unknown) => { if (reason instanceof AccessDenied && !abort.signal.aborted) setRestricted(true) }
    void request<{ available: boolean }>('browser', { signal: abort.signal }).then(value => setBrowserAvailable(value.available)).catch(failed)
    void request<{ available: boolean }>('canvas', { signal: abort.signal }).then(value => setCanvasAvailable(value.available)).catch(failed)
    return () => abort.abort()
  }, [restricted])
  useEffect(() => {
    const abort = new AbortController()
    const poll = () => refresh(abort.signal).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    void poll()
    const timer = window.setInterval(poll, 8000)
    return () => { window.clearInterval(timer); abort.abort() }
  }, [])
  useEffect(() => {
    if (restricted) { setClaude({ state: 'disconnected', restricted: true }); setProvider('gemini'); return }
    const abort = new AbortController()
    const poll = () => request<ClaudeStatus>('claude', { signal: abort.signal }).then(setClaude).catch(reason => {
      if (!abort.signal.aborted && reason instanceof AccessDenied) setRestricted(true)
    })
    void poll()
    const timer = window.setInterval(poll, claude.state === 'connecting' ? 2000 : 15000)
    return () => { window.clearInterval(timer); abort.abort() }
  }, [claude.state, restricted])
  useEffect(() => {
    if (!selected) return
    const abort = new AbortController()
    const url = 'missions/' + selected
    setLastSync(0)
    setStream(false)
    let pendingRead = false
    const receive = (next: Mission) => {
      if (!abort.signal.aborted && next.id === selected) { update(next); setLastSync(Date.now()) }
    }
    async function poll() {
      if (pendingRead) return
      pendingRead = true
      try { receive(await request<Mission>(url, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(6000)]) })) }
      catch { /* El siguiente sondeo vuelve a intentar la lectura. */ }
      finally { pendingRead = false }
    }
    void poll()
    const source = new EventSource('/v1/' + url + '/events')
    source.addEventListener('open', () => setStream(true))
    source.addEventListener('error', () => { setStream(false); void poll() })
    source.addEventListener('snapshot', e => {
      try { receive(JSON.parse(e.data) as Mission) } catch { void poll() }
    })
    const timer = window.setInterval(poll, 5000)
    return () => { abort.abort(); source.close(); window.clearInterval(timer) }
  }, [selected])
  const displayed = mission?.id === selected ? mission : undefined
  const statusFor = (item: Item) => missionStatus(item.id === displayed?.id ? displayed : item)
  const plan = displayed?.plan.at(-1)
  const lastStep = [...(plan?.nodes ?? [])].reverse().find(node => displayed?.steps[node.id]?.output && displayed.steps[node.id]?.state === 'done')
  const deliverable = displayed?.result ?? (lastStep ? displayed?.steps[lastStep.id]?.output : undefined)
  const layers = new Map<string, number>()
  function layer(id: string): number {
    const known = layers.get(id)
    if (known !== undefined) return known
    const depth = Math.max(0, ...(plan?.nodes.find(node => node.id === id)?.dependsOn.map(dep => layer(dep) + 1) ?? []))
    layers.set(id, depth)
    return depth
  }
  const phases = Array.from(new Set(plan?.nodes.map(node => layer(node.id)) ?? [])).sort((a, b) => a - b)
  const pending = items.filter(item => item.pending > 0)
  const pendingEmails = agenda.pendingEmail.length
  const totalPending = pending.reduce((sum, item) => sum + item.pending, 0) + pendingEmails + Number(!!publication)
  useEffect(() => {
    if (page === 'atencion' && !pending.some(item => item.id === selected)) select(pending[0]?.id ?? '')
    if (page === 'mision' && !selected) select(items[0]?.id ?? '')
  }, [page, items, selected])
  const openMission = (id: string) => { select(id); setQuestion(''); navigate('mision') }
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => {
    void perform(async () => { await post('agenda/' + id + '/email', { choice }) })
  }
  function resolvePublication(card: PublicationCard, choice: 'approve' | 'reject') {
    setPublicationMessage('')
    void perform(async () => {
      const { result } = await post<{ result: string }>('projects/' + card.mission + '/publication/decision', { id: card.id, choice })
      setPublication(null)
      setPublicationMessage(result === 'rejected' ? 'Solicitud rechazada; no se cambió el sitio público.'
        : result === 'verified' ? 'Operación completada y comprobada en la URL pública.'
          : 'Hosting aplicó la operación, pero la URL pública no pasó el re-test.')
    })
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action(); await refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo completar la operación.') }
    finally { setBusy(false) }
  }
  const conversationOptions = () => ({ provider, ...(provider === 'claude' && fallback ? { fallbackCents: Number(fallback) } : {}) })
  function showMission(next: Mission) {
    setItems(items => [{ id: next.id, goal: next.goal, state: next.state, pending: 0, projectProgress: next.projectProgress }, ...items.filter(item => item.id !== next.id)])
    update(next); openMission(next.id)
    setOutput(next.project ? 'Lienzo' : 'Chat')
  }
  useEffect(() => {
    if (page !== 'inicio' || restricted || responding) return
    const abort = new AbortController()
    void request<ThreadItem[]>('threads', { signal: abort.signal }).then(setThreads).catch(() => {})
    return () => abort.abort()
  }, [page, restricted, responding])
  async function openThread(id: string) {
    if (responding) return
    await perform(async () => {
      const saved = await request<Thread>('threads/' + id)
      setThread(saved)
      setProvider(saved.provider ?? 'gemini'); setFallback('')
      navigate('inicio')
    })
  }
  async function ask(text: string) {
    const next = thread ?? { id: crypto.randomUUID(), title: text, messages: [] }
    setThread({ ...next, messages: [...next.messages, { role: 'user', text }] })
    setPreview(''); setResponding(true); setError('')
    try {
      const res = await fetch('/v1/threads/' + next.id + '/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, ...conversationOptions() }) })
      await readConversation(res, (event, data) => {
        if (event === 'delta' && typeof data === 'string') setPreview(text => text + data)
        if (event === 'artifact.pending') setDraftingArtifact(true)
        if (event === 'artifact.draft' && typeof data === 'string') setArtifactDraft(data)
        if (event === 'answer') {
          const answer = data as Answer
          setThread(current => current && ({ ...current, messages: [...current.messages, { role: 'assistant', ...answer }],
            ...(answer.artifact ? { artifacts: [...(current.artifacts ?? []), answer.artifact], activeArtifact: answer.artifact.version } : {}) }))
        }
        if (event === 'mission') {
          const mission = data as Mission
          setThread(current => current && ({ ...current, messages: [...current.messages, { role: 'assistant', text: 'Misión creada.', missionId: mission.id }] }))
          showMission(mission)
        }
        if (event === 'error') setError(String(data))
      })
    } catch (error) { setError(error instanceof Error ? error.message : 'No se pudo responder.') }
    finally { setResponding(false); setPreview(''); setDraftingArtifact(false); setArtifactDraft('') }
  }
  async function generateImage(text: string) {
    if (!imagesAvailable || restricted || responding || busy) return
    const id = thread?.id ?? crypto.randomUUID()
    await perform(async () => {
      setThread(await post<Thread>('threads/' + id + '/images', { text }))
      setGoal('')
    })
  }
  function restoreArtifact(version: number) {
    if (!thread) return
    void perform(async () => setThread(await post<Thread>('threads/' + thread.id + '/artifacts/restore', { version })))
  }
  function convert() {
    if (!thread) return
    void perform(async () => {
      const result = await post<{ mission: Mission; thread: Thread }>('threads/' + thread.id + '/mission', conversationOptions())
      setThread(result.thread); showMission(result.mission)
    })
  }
  function launch(event: FormEvent) {
    event.preventDefault()
    const objective = goal.trim()
    if (!objective) return
    if (restricted || !browserAvailable || provider !== 'gemini' || !browserUrl.trim()) {
      setGoal('')
      void ask(objective)
      return
    }
    void perform(async () => {
      const next = await post<Mission>('missions', { goal: objective, browserUrl: browserUrl.trim() }, { 'Idempotency-Key': crypto.randomUUID() })
      showMission(next); setGoal(''); setBrowserUrl('')
    })
  }
  function send(event: FormEvent) {
    event.preventDefault()
    const text = question.trim()
    if (!text || !displayed) return
    void perform(async () => {
      update(await post<Mission>('missions/' + displayed.id + '/chat', { text })); setQuestion('')
    })
  }
  function resolve(decision: Decision, choice: 'approve' | 'reject') {
    void perform(async () => { update(await post<Mission>('decisions/' + decision.id + '/resolve', { version: decision.version, choice })) })
  }
  return <AppShell page={page} navigate={navigate} pending={totalPending} startNew={responding ? undefined : () => setThread(undefined)} tools={<a className="button secondary compact" href="?demo">Ver demo</a>}>
        {error && <p className="callout" role="alert">{error}</p>}
        {page === 'inicio' && <div className="dashboard">
          <HomeAgenda pending={totalPending} scheduled={agenda.next.length} missions={items.length}>
            <AgendaWidgets clock={clock} heading="Próximas ejecuciones" rules={agenda.next.flatMap(rule => rule.nextAt === null ? [] : [
              { id: rule.id, title: rule.title, source: new Date(rule.nextAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) },
            ])} />
          </HomeAgenda>
          <section className="surface dashboard-main">
            <div className="dashboard-heading"><Glyph name="target" /><h1>Mis objetivos</h1></div>
            {thread && <LiveConversation key={thread.id} thread={thread} preview={preview} busy={responding || busy} draftingArtifact={draftingArtifact} artifactDraft={artifactDraft} send={text => void ask(text)} generateImage={imagesAvailable && !restricted ? text => void generateImage(text) : undefined} openMission={openMission} convert={convert} reset={() => setThread(undefined)} restoreArtifact={restoreArtifact} />}
            <form className="composer" onSubmit={launch} hidden={!!thread}>
              <label htmlFor="goal" className="sr-only">¿Qué quieres conseguir?</label>
              <motion.div layout="size" transition={layoutSpring} className="quick-entry textured"><Plus size={23} strokeWidth={1.5} aria-hidden="true" /><textarea id="goal" rows={1} value={goal} maxLength={900} onChange={event => setGoal(event.target.value)} onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (goal.trim() && !busy) event.currentTarget.form?.requestSubmit()
                }
              }} placeholder="Pregunta o pide algo…" required /><span className="enter-hint" aria-hidden="true"><kbd>↵</kbd> ENTER</span></motion.div>
              <div className="compose-actions"><div className="mission-options">
                {imagesAvailable && !restricted && <button type="button" className="button secondary compact" title="Solo la descripción se envía a Gemini en Bélgica; la imagen queda privada en la misma región."
                  disabled={busy || !goal.trim()} onClick={() => void generateImage(goal.trim())}>Generar imagen</button>}
                <label>Modelo <select value={provider} onChange={event => setProvider(event.target.value === 'claude' ? 'claude' : 'gemini')}>
                  <option value="gemini">Gemini</option><option value="claude" disabled={!claude.canSubmit || !['connected', 'quota_exhausted'].includes(claude.state)}>Claude Pro</option>
                </select></label>
                {(!restricted && (browserAvailable || provider === 'claude')) && <details className="advanced"><summary>Más opciones</summary><div>
                  {provider === 'claude' ? <label>Límite de respaldo Gemini (¢ USD)<input type="number" value={fallback} min={10} max={10000} step={10} onChange={event => setFallback(event.target.value)} placeholder="Sin respaldo" /></label>
                    : <label>URL del operador<input type="url" value={browserUrl} maxLength={800} onChange={event => setBrowserUrl(event.target.value)} placeholder="https://…" /></label>}
                </div></details>}
              </div><button className="button primary" disabled={busy || !goal.trim()}>{!restricted && browserAvailable && provider === 'gemini' && browserUrl.trim() ? 'Usar operador' : 'Enviar'} <ArrowRight size={17} /></button></div>
            </form>
            {threads.length > 0 && <details className="home-group"><summary><ChevronDown size={17} /><span className="group-title">Conversaciones recientes</span></summary>
              <div className="stack">{threads.map(item => <button type="button" className="button secondary compact" key={item.id} disabled={responding || busy} onClick={() => void openThread(item.id)}>{item.title}</button>)}</div>
            </details>}
            <details className="home-group" open><summary><ChevronDown size={17} /><span className="group-title">Plantillas</span><span className="badge">{templates.length}</span></summary>
              <TemplateList items={templates} choose={template => { if ('goal' in template && !responding) { setThread(undefined); setGoal(template.goal); requestAnimationFrame(() => document.getElementById('goal')?.focus()) } }} />
            </details>
            <div className="section-title"><h2>Resumen</h2></div>
            <div className="home-grid">
              {items[0] && <article className="panel overview"><div className="over-icon purple"><Glyph name="mission" /></div><div className="overview-copy"><div className="eyebrow">MISIÓN RECIENTE</div><h3>{items[0].goal}</h3><small>{statusFor(items[0])}</small></div><button className="icon-btn" aria-label="Ver misión reciente" onClick={() => openMission(items[0].id)}><ArrowUpRight size={20} /></button></article>}
              <article className="panel overview"><div className="over-icon amber"><Glyph name="attention" size={20} /></div><div className="overview-copy"><div className="eyebrow">ATENCIÓN</div><h3>{totalPending} {totalPending === 1 ? 'respuesta pendiente' : 'respuestas pendientes'}</h3></div><a className="icon-btn" href="#atencion" aria-label="Ver atención"><ArrowUpRight size={20} /></a></article>
            </div>
          </section>
        </div>}
        {page === 'ajustes' && <><Heading title="Ajustes" icon="settings" />{restricted && <p className="callout">El operador, el Lienzo y Claude Pro requieren acceso de propietario.</p>}<LiveSetup claude={claude} setClaude={setClaude} browser={!restricted && browserAvailable} post={post} start={() => navigate('inicio')} /></>}
        {page === 'canales' && <><Heading title="Canales" icon="channels" /><section className="panel settings"><WebChannel /></section></>}
        {page === 'actividad' && <><Heading title="Actividad" icon="activity" /><LiveRuns runs={agenda.recent} busy={busy} open={openMission} resolve={resolveEmail} /></>}
        {page === 'atencion' && <><Heading title="Necesita tu atención" icon="attention" /><LiveRuns runs={agenda.pendingEmail} attention busy={busy} open={openMission} resolve={resolveEmail} />
          {publication && !restricted && <PublicationAttention card={publication} busy={busy} resolve={resolvePublication} />}
          {publicationMessage && <p role="status">{publicationMessage}</p>}
        </>}
        {page === 'automatizaciones' && <><Heading title="Automatizaciones" icon="automation" /><LiveAutomations rules={rules} post={post} perform={action => { void perform(action) }} busy={busy} /></>}
        {page === 'mision' && <Heading title="Misiones" icon="mission" />}
        {(page === 'mision' || page === 'atencion') && <div className="live-grid">
          <nav className="surface stack" aria-label="Listado de misiones">{(page === 'atencion' ? pending : items).map(item => <button type="button" key={item.id} aria-pressed={selected === item.id} onClick={() => { select(item.id); setQuestion('') }} className="button secondary live-mission"><span>{item.goal}<small>{statusFor(item)}</small></span><ArrowRight size={14} /></button>)}
            {(page === 'atencion' ? pending : items).length === 0 && (page !== 'atencion' || !publication) &&
              <p>{page === 'atencion' ? 'Sin decisiones pendientes.' : 'Aún no hay misiones.'}</p>}
          </nav>
          {displayed && <div className="stack">
            {displayed.browserUrl && !restricted && browserAvailable && <LiveBrowser key={displayed.id} id={displayed.id} post={post}
              active={['queued', 'running', 'waiting'].includes(displayed.state)} />}
            {displayed.block && <section className="surface stack" aria-label="La misión necesita tu atención">
              <h2>{displayed.block.kind === 'quota' ? 'Cuota de Claude agotada' : displayed.block.kind === 'access' ? 'Comprueba el acceso a Claude' : 'La misión necesita tu atención'}</h2>
              <p>{displayed.block.message}</p>
              <div className="card-top"><button className="button primary compact" disabled={busy} onClick={() => { void perform(async () => { update(await post<Mission>('missions/' + displayed.id + '/retry', {})) }) }}>Reanudar misión</button>
                {displayed.block.kind === 'access' && <a className="button secondary compact" href="#ajustes">Abrir Ajustes</a>}</div>
            </section>}
            <section className="surface stack" aria-label="Plan">
              <div className="card-top"><h2>{displayed.goal}</h2><span className="badge">{missionStatus(displayed)}</span></div>
              {displayed.projectProgress && <LiveProjectProgress progress={displayed.projectProgress} state={displayed.state} />}
              {displayed.threadId && <button className="button secondary compact" onClick={() => void openThread(displayed.threadId!)}>Ver conversación</button>}
              <p role="status"><small>{lastSync && clock - lastSync < 15000 ? stream ? 'En directo' : 'Sondeo activo' : 'Esperando actualización'}{plan && ` · ${plan.nodes.filter(node => displayed.steps[node.id]?.state === 'done').length}/${plan.nodes.length} pasos completados`}</small></p>
              {displayed.activity && <div role="status">
                {displayed.activity.phase === 'planning' ? `Planificando con ${displayed.execution?.provider === 'claude' ? 'Claude' : 'Gemini'}`
                  : displayed.activity.phase === 'verifying' ? 'Verificando el resultado'
                    : displayed.activity.stepIds.map(id => plan?.nodes.find(node => node.id === id)?.title).filter(Boolean).join(' · ') || 'Actualizando el plan'}
                {' · '}{duration(clock - displayed.activity.startedAt)} en marcha
              </div>}
              {displayed.retrying && !displayed.activity && <p className="callout" role="status">Reintento {displayed.retrying.attempt} {displayed.retrying.at > clock ? 'en ' + duration(displayed.retrying.at - clock) : 'pendiente'}: {displayed.retrying.message}</p>}
              {!plan && !displayed.activity && !displayed.retrying && <p>{displayed.state === 'queued' ? 'Esperando turno para preparar el plan.' : displayed.state === 'running' ? 'Preparando el plan…' : 'Sin plan.'}</p>}
              {plan && <details className="panel mission-disclosure" open><summary><Glyph name="mission" size={19} /><div><strong>Ver detalle técnico</strong></div><ChevronDown className="disclosure-caret" size={19} /></summary>
              <div className="graph" aria-label="Grafo de dependencias">
              <div className="plan-history"><div className="eyebrow">HISTORIAL DEL PLAN</div>{displayed.plan.map(revision => <p key={revision.version}><strong>{revision.version === 1 ? 'v1' : `v${revision.version - 1} → v${revision.version}`}</strong> · {revision.reason}</p>)}</div>
              {phases.map(phase => <section className="plan-phase" key={phase}><div className="phase"><ArrowDown size={16} /> Etapa {phase + 1}</div><div className="plan-nodes">
              {plan.nodes.filter(node => layer(node.id) === phase).map(node => <motion.article layout="position" className="panel step-card" key={node.id}>
                <div className="card-top"><h3>{node.title}</h3><span className="badge">{displayed.activity?.stepIds.includes(node.id) ? 'En marcha' : states[displayed.steps[node.id]?.state ?? 'queued']}</span></div>
                <p className="node-deps">{node.dependsOn.length ? 'Depende de: ' + node.dependsOn.map(id => plan.nodes.find(step => step.id === id)?.title).join(' · ') : 'Sin dependencias'}</p>
                {displayed.steps[node.id]?.error && <p className="callout">{displayed.steps[node.id].error}{displayed.steps[node.id].state === 'queued' && ' Reintento programado.'}</p>}
                {displayed.steps[node.id]?.output && <details open={displayed.steps[node.id].state === 'failed' || undefined}><summary>Resultado</summary><p className="live-text">{displayed.steps[node.id].output}</p></details>}
                {displayed.activity?.previews?.[node.id] && <details open><summary>Vista parcial</summary><p className="live-text">{displayed.activity.previews[node.id]}</p></details>}
              </motion.article>)}
              </div></section>)}</div></details>}
              {['queued', 'running', 'waiting'].includes(displayed.state) && <button className="button secondary compact" disabled={busy} onClick={() => { void perform(async () => { update(await post<Mission>('missions/' + displayed.id + '/cancel', {})) }) }}>Cancelar misión</button>}
              {displayed.state === 'failed' && !displayed.browserUrl && (!plan || plan.nodes.some(node => displayed.steps[node.id]?.state === 'failed' && node.dependsOn.every(id => displayed.steps[id]?.state === 'done'))) &&
                <button className="button primary compact" disabled={busy} onClick={() => { void perform(async () => { update(await post<Mission>('missions/' + displayed.id + '/retry', {})) }) }}>Reintentar</button>}
            </section>
            {['running', 'waiting'].includes(displayed.state) && displayed.decisions.filter(decision => !decision.choice).map(decision => {
              const node = plan?.nodes.find(step => step.id === decision.stepId)
              return <section className="surface stack" key={decision.id}>
                <h2>Aprobación · {node?.title}</h2><p>{node?.instruction}</p><small>Motivo: {node?.risks.map(risk => risks[risk]).join(', ')} · v{displayed.projectProgress?.version ?? decision.version}</small>
                <div className="card-top"><button className="button primary" disabled={busy} onClick={() => resolve(decision, 'approve')}>Aprobar</button><button className="button secondary" disabled={busy} onClick={() => resolve(decision, 'reject')}>Rechazar</button></div>
              </section>
            })}
            <section className="panel outputs" aria-label="Salidas de misión">
              <div className="outputs-head"><h2>Resultados</h2></div>
              <div className="output-switch" role="group" aria-label="Tipo de salida">{outputs.map(item => <button key={item} aria-pressed={output === item} onClick={() => setOutput(item)}>{item}</button>)}</div>
              {output === 'Chat' && <div className="output-body mission-chat">
              {displayed.chat.map((message, i) => <article key={i}><span>{message.role === 'user' ? 'Tú' : 'Nexo'}</span><p className="live-text">{message.text}</p></article>)}
              <form className="form-stack" onSubmit={send}><label>Pregunta sobre esta misión<textarea rows={2} maxLength={900} value={question} onChange={event => setQuestion(event.target.value)} required /></label><button className="button primary" disabled={busy}>Enviar</button></form>
              </div>}
              {output !== 'Chat' && <div className="output-body stack">
                {output === 'Entregables' && displayed.state === 'completed' && deliverable && <details open><summary>Resultado de la misión</summary><p className="live-text">{deliverable}</p></details>}
                {!restricted && (displayed.projectBuild || displayed.projectRelease) ? <LiveProject key={displayed.id} id={displayed.id}
                  digest={displayed.projectBuild?.digest} updated={displayed.events.length} request={request}
                  progress={displayed.projectProgress} state={displayed.state}
                  attention={publication} onPublication={setPublication}
                  editable={['completed', 'failed', 'cancelled'].includes(displayed.state)}
                  revise={async (text, generation) => {
                    const next = await post<Mission>('projects/' + displayed.id + '/revisions', { text, generation })
                    update(next)
                    return next.projectProgress?.version
                  }} />
                  : !restricted && canvasAvailable ? <LiveCanvas key={displayed.id + output} id={displayed.id} request={request} post={post} deliverables={output === 'Entregables'} completed={displayed.state === 'completed'} project={displayed.project === 'web'} />
                  : <p>{restricted ? 'El Lienzo requiere acceso de propietario.' : 'El Lienzo no está disponible.'}</p>}
              </div>}
            </section>
          </div>}
        </div>}
  </AppShell>
}
