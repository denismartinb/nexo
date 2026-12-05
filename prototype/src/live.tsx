import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import { Glyph } from './glyph'
import { LiveAgenda, LiveAutomations } from './live-automations'
import type { Agenda, Rule } from './live-automations'
import { LiveClaude } from './live-claude'
import type { ClaudeStatus } from './live-claude'
import { LiveBrowser } from './live-browser'
import { LiveCanvas } from './live-canvas'
import { LiveSetup } from './live-setup'

const states = { queued: 'En cola', running: 'En marcha', waiting: 'En espera', completed: 'Completada', failed: 'Incompleta', cancelled: 'Cancelada', done: 'Hecho', rejected: 'Rechazado' }
const risks = { cost: 'coste', publication: 'publicación', personal_data: 'datos personales', irreversible: 'acción irreversible' }
type Item = { id: string; goal: string; state: keyof typeof states; pending: number }
type Decision = { id: string; stepId: string; version: number; choice?: string; expiresAt: number }
type Mission = Omit<Item, 'pending'> & {
  browserUrl?: string
  plan: { version: number; reason: string; nodes: { id: string; title: string; instruction: string; dependsOn: string[]; risks: (keyof typeof risks)[] }[] }[]
  steps: Record<string, { state: keyof typeof states; output?: string }>
  decisions: Decision[]
  chat: { role: 'user' | 'assistant'; text: string }[]
  events: { id: number }[]
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch('/v1/' + path, { ...init, cache: 'no-store' })
  if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('No se pudo conectar con Nexo.')
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? 'No se pudo completar la operación.')
  return data as T
}

function post<T>(path: string, body: unknown, extra?: Record<string, string>) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...extra } })
}

export function Connected({ demo }: { demo: ReactNode }) {
  const [mode, setMode] = useState<'loading' | 'demo' | 'live'>(() => new URLSearchParams(location.search).has('demo') || location.protocol === 'file:' ? 'demo' : 'loading')
  useEffect(() => {
    if (mode !== 'loading') return
    const controller = new AbortController()
    request<{ service: string }>('health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(res => setMode(res.service === 'nexo' ? 'live' : 'demo'))
      .catch(() => { if (!controller.signal.aborted) setMode('demo') })
    return () => controller.abort()
  }, [mode])
  if (mode === 'loading') return <div className="content" role="status">Abriendo Nexo…</div>
  return mode === 'demo' ? demo : <Live />
}

function Live() {
  const [items, setItems] = useState<Item[]>([])
  const [selected, select] = useState('')
  const [mission, setMission] = useState<Mission>()
  const [tab, setTab] = useState<'home' | 'missions' | 'attention' | 'automations' | 'settings'>('home')
  const [claude, setClaude] = useState<ClaudeStatus>({ state: 'disconnected' })
  const [provider, setProvider] = useState<'gemini' | 'claude'>('gemini')
  const [fallback, setFallback] = useState('')
  const [rules, setRules] = useState<Rule[]>([])
  const [agenda, setAgenda] = useState<Agenda>({ next: [], recent: [], pendingEmail: [] })
  const [goal, setGoal] = useState('')
  const [browserAvailable, setBrowserAvailable] = useState(false)
  const [canvasAvailable, setCanvasAvailable] = useState(false)
  const [browserUrl, setBrowserUrl] = useState('')
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const update = (next: Mission) => setMission(current => current?.id === next.id && current.events.length > next.events.length ? current : next)
  const refresh = (signal?: AbortSignal) => Promise.all([
    request<Item[]>('missions', { signal }).then(setItems),
    request<Agenda>('agenda', { signal }).then(setAgenda),
    request<Rule[]>('automations', { signal }).then(setRules),
  ])
  useEffect(() => {
    const abort = new AbortController()
    void request<{ available: boolean }>('browser', { signal: abort.signal }).then(value => setBrowserAvailable(value.available)).catch(() => {})
    void request<{ available: boolean }>('canvas', { signal: abort.signal }).then(value => setCanvasAvailable(value.available)).catch(() => {})
    return () => abort.abort()
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    const poll = () => refresh(abort.signal).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    void poll()
    const timer = window.setInterval(poll, 8000)
    return () => { window.clearInterval(timer); abort.abort() }
  }, [])
  useEffect(() => {
    const abort = new AbortController()
    const poll = () => request<ClaudeStatus>('claude', { signal: abort.signal }).then(setClaude).catch(() => {})
    void poll()
    const timer = window.setInterval(poll, claude.state === 'connecting' ? 2000 : 15000)
    return () => { window.clearInterval(timer); abort.abort() }
  }, [claude.state])
  useEffect(() => {
    if (!selected) return
    const abort = new AbortController()
    const url = 'missions/' + selected
    const poll = () => request<Mission>(url, { signal: abort.signal }).then(update).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    void poll()
    const source = new EventSource('/v1/' + url + '/events')
    source.addEventListener('snapshot', e => update(JSON.parse(e.data) as Mission))
    const timer = window.setInterval(poll, 12000)
    return () => { abort.abort(); source.close(); window.clearInterval(timer) }
  }, [selected])
  const displayed = mission?.id === selected ? mission : undefined
  const plan = displayed?.plan.at(-1)
  const pending = items.filter(item => item.pending > 0)
  const pendingEmails = agenda.pendingEmail.length
  const totalPending = pending.reduce((sum, item) => sum + item.pending, 0) + pendingEmails
  const openMission = (id: string) => { select(id); setQuestion(''); setTab('missions') }
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => {
    void perform(async () => { await post('agenda/' + id + '/email', { choice }) })
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action(); await refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo completar la operación.') }
    finally { setBusy(false) }
  }
  function launch(event: FormEvent) {
    event.preventDefault()
    const objective = goal.trim()
    if (!objective) return
    void perform(async () => {
      const execution = provider === 'claude' ? { provider, ...(fallback ? { fallbackCents: Number(fallback) } : {}) } : undefined
      const next = await post<Mission>('missions', { goal: objective, ...(execution ? { execution } : {}),
        ...(browserAvailable && provider === 'gemini' && browserUrl.trim() ? { browserUrl: browserUrl.trim() } : {}) }, { 'Idempotency-Key': crypto.randomUUID() })
      select(next.id); update(next); setGoal(''); setBrowserUrl(''); setTab('missions')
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
  return <div className="app">
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="Nexo"><Glyph name="nexo" /></a>
    </aside>
    <div className="shell">
      <header className="topbar"><div><span className="crumb">Espacio</span><strong>Principal</strong></div><div><a className="button secondary compact" href="?demo">Ver demo</a></div></header>
      <main className="content live-content">
        <nav className="live-nav" aria-label="Menú principal">
          <button className="button secondary compact" aria-current={tab === 'home' ? 'page' : undefined} onClick={() => setTab('home')}>Inicio</button>
          <button className="button secondary compact" aria-current={tab === 'missions' ? 'page' : undefined} onClick={() => setTab('missions')}><Glyph name="mission" size={16} /> Misiones</button>
          <button className="button secondary compact" aria-current={tab === 'automations' ? 'page' : undefined} onClick={() => setTab('automations')}>Automatizaciones</button>
          <button className="button secondary compact" aria-current={tab === 'attention' ? 'page' : undefined} onClick={() => { setTab('attention'); select(pending[0]?.id ?? '') }}><Glyph name="attention" size={16} /> Atención {totalPending > 0 && <small>{totalPending}</small>}</button>
          <button className="button secondary compact" aria-current={tab === 'settings' ? 'page' : undefined} onClick={() => setTab('settings')}>Ajustes</button>
        </nav>
        <h1>{{ home: 'Inicio', missions: 'Misiones', automations: 'Automatizaciones', attention: 'Necesita tu atención', settings: 'Ajustes' }[tab]}</h1>
        {error && <p className="callout" role="alert">{error}</p>}
        {(tab === 'home' || tab === 'missions') && <form className="surface form-stack" onSubmit={launch}>
          <label>¿Qué quieres conseguir?<textarea rows={2} value={goal} maxLength={900} onChange={event => setGoal(event.target.value)} required /></label>
          <label>Modelo<select value={provider} onChange={event => setProvider(event.target.value === 'claude' ? 'claude' : 'gemini')}>
            <option value="gemini">Gemini (Bélgica)</option>
            <option value="claude" disabled={!claude.canSubmit || !['connected', 'quota_exhausted'].includes(claude.state)}>Claude Pro</option>
          </select></label>
          {provider === 'claude' && <label>Autorizar respaldo Gemini en Vertex: límite estimado en céntimos USD (opcional)
            <input type="number" value={fallback} min={10} max={10000} step={10} onChange={event => setFallback(event.target.value)} placeholder="Sin respaldo" /></label>}
          <button className="button primary" disabled={busy}><Plus size={16} /> Nueva misión</button>
          {browserAvailable && provider === 'gemini' && <label>URL para el operador (opcional)
            <input type="url" value={browserUrl} maxLength={800} onChange={event => setBrowserUrl(event.target.value)} placeholder="https://…" /></label>}
          <small>{browserAvailable ? 'Los envíos externos requieren aprobación.' : 'Solo trabajo de texto · Sin publicación ni acciones externas.'}</small>
        </form>}
        {tab === 'home' && claude.available && claude.state !== 'connected' && <details className="surface stack"><summary>Configurar Claude Pro (opcional)</summary>
          <LiveClaude status={claude} setStatus={setClaude} post={post} /></details>}
        {tab === 'settings' && <LiveSetup claude={claude} setClaude={setClaude} browser={browserAvailable} post={post} start={() => setTab('home')} />}
        {(tab === 'home' || tab === 'attention') && <LiveAgenda agenda={agenda} attention={tab === 'attention'} busy={busy} open={openMission} resolve={resolveEmail} />}
        {tab === 'automations' && <LiveAutomations rules={rules} post={post} perform={action => { void perform(action) }} busy={busy} />}
        {(tab === 'missions' || tab === 'attention') && <div className="live-grid">
          <nav className="surface stack" aria-label="Listado de misiones">{(tab === 'attention' ? pending : items).map(item => <button type="button" key={item.id} aria-pressed={selected === item.id} onClick={() => { select(item.id); setQuestion('') }} className="button secondary live-mission"><span>{item.goal}<small>{states[item.state]}</small></span><ArrowRight size={14} /></button>)}
            {(tab === 'attention' ? pending : items).length === 0 && <p>{tab === 'attention' ? 'Sin decisiones pendientes.' : 'Aún no hay misiones.'}</p>}
          </nav>
          {displayed && <div className="stack">
            {displayed.state === 'completed' && canvasAvailable && <LiveCanvas key={displayed.id} id={displayed.id} request={request} post={post} />}
            {displayed.browserUrl && browserAvailable && <LiveBrowser key={displayed.id} id={displayed.id} post={post}
              active={['queued', 'running', 'waiting'].includes(displayed.state)} />}
            <section className="surface stack" aria-label="Plan">
              <div className="card-top"><h2>{displayed.goal}</h2><span className="badge">{states[displayed.state]}</span></div>
              {!plan && <p>Preparando el plan…</p>}
              {displayed.plan.map(revision => <p key={revision.version}><strong>{revision.version === 1 ? 'v1' : `v${revision.version - 1} → v${revision.version}`}</strong> · {revision.reason}</p>)}
              {plan?.nodes.map(node => <article className="panel live-step" key={node.id}>
                <div className="card-top"><h3>{node.title}</h3><span className="badge">{states[displayed.steps[node.id]?.state ?? 'queued']}</span></div>
                {node.dependsOn.length > 0 && <small>Depende de: {node.dependsOn.map(id => plan.nodes.find(step => step.id === id)?.title).join(', ')}</small>}
                {displayed.steps[node.id]?.output && <details><summary>Resultado</summary><p className="live-text">{displayed.steps[node.id].output}</p></details>}
              </article>)}
              {['queued', 'running', 'waiting'].includes(displayed.state) && <button className="button secondary compact" disabled={busy} onClick={() => { void perform(async () => { update(await post<Mission>('missions/' + displayed.id + '/cancel', {})) }) }}>Cancelar misión</button>}
            </section>
            {['running', 'waiting'].includes(displayed.state) && displayed.decisions.filter(decision => !decision.choice).map(decision => {
              const node = plan?.nodes.find(step => step.id === decision.stepId)
              return <section className="surface stack" key={decision.id}>
                <h2>Aprobación · {node?.title}</h2><p>{node?.instruction}</p><small>Motivo: {node?.risks.map(risk => risks[risk]).join(', ')} · v{decision.version}</small>
                <div className="card-top"><button className="button primary" disabled={busy} onClick={() => resolve(decision, 'approve')}>Aprobar</button><button className="button secondary" disabled={busy} onClick={() => resolve(decision, 'reject')}>Rechazar</button></div>
              </section>
            })}
            <section className="surface stack" aria-label="Chat">
              <h2>Chat</h2>
              {displayed.chat.map((message, i) => <div className="panel live-step" key={i}><strong>{message.role === 'user' ? 'Tú' : 'Nexo'}</strong><p className="live-text">{message.text}</p></div>)}
              <form className="form-stack" onSubmit={send}><label>Pregunta sobre esta misión<textarea rows={2} maxLength={900} value={question} onChange={event => setQuestion(event.target.value)} required /></label><button className="button primary" disabled={busy}>Enviar</button></form>
            </section>
          </div>}
        </div>}
      </main>
    </div>
  </div>
}
