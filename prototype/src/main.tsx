import { createRoot } from 'react-dom/client'
import { AnimatePresence, LayoutGroup, motion, MotionConfig, useIsPresent, useReducedMotion } from 'motion/react'
import { forwardRef, useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronRight, Menu, Mic, Plus, X } from 'lucide-react'
import { defaultPermissions, defaultRouting, example, initialAutomations, initialDecisions, modelName, models, permissionIssue, type Automation, type AutomationKind, type Decision, type Entry, type Mission, type MissionMode, type Routing } from './simulation'
import { demos, missionPlan, modes, outputs, readChoice, replanAt, type Output } from './mission-plan'
import { MissionDetails } from './mission-view'
import { Connected } from './live'
import { ChannelList, TemplateList, WebChannel, Welcome, templates, type AutomationTemplate, type ChannelId, type Template } from './welcome'
import { Agenda } from './agenda'
import { Glyph, IconTile, type GlyphName } from './glyph'
import './style.css'

const pages = [
  { id: 'inicio', name: 'Inicio', icon: 'home' },
  { id: 'mision', name: 'Misiones', icon: 'mission' },
  { id: 'atencion', name: 'Necesita tu atención', icon: 'attention' },
  { id: 'automatizaciones', name: 'Automatizaciones', icon: 'automation' },
  { id: 'canales', name: 'Canales', icon: 'channels' },
  { id: 'actividad', name: 'Actividad', icon: 'activity' },
  { id: 'ajustes', name: 'Ajustes', icon: 'settings' },
] as const
type Page = typeof pages[number]['id']
type BotProfile = { name: string; goal: string }
const initialBot = { name: 'Nexo de operaciones', goal: 'Supervisar y mejorar la operación del catálogo digital.' }
const prompts = ['Revisa la calidad de un informe', 'Prepara un resumen de incidencias', 'Documenta un proceso del equipo']
const urgency = { Bloqueo: 0, Aprobación: 1, Decisión: 2 }
const initialFeed: Entry[] = [
  { id: 'seed-1', kind: 'automation', time: 0, title: 'Slack recibió una incidencia', detail: '#soporte · Se preparó un borrador de diagnóstico' },
  { id: 'seed-2', kind: 'automation', time: 0, title: 'Revisión programada de CI', detail: 'Horario · Se registró el resumen en el espacio de demostración' },
  { id: 'seed-3', kind: 'mission', time: 0, title: 'Tres subagentes terminaron su trabajo', detail: example.goal + ' · La entrega espera tu decisión' },
]
function readPage(): Page {
  const id = window.location.hash.slice(1)
  return pages.find(page => page.id === id)?.id ?? 'inicio'
}
function useLocal<T,>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try { const saved = localStorage.getItem('nexo:' + key); return saved ? JSON.parse(saved) as T : initial } catch { return initial }
  })
  useEffect(() => {
    try { localStorage.setItem('nexo:' + key, JSON.stringify(value)) } catch { /* El modo local puede impedir la persistencia. */ }
  }, [key, value])
  return [value, setValue] as const
}
function stamp(time: number) {
  return time ? new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' }).format(time) : 'Ejemplo'
}
function uid() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9) }
function Badge({ children, tone = '' }: { children: React.ReactNode; tone?: string }) {
  return <span className={'badge ' + tone}>{children}</span>
}
const layoutSpring = { type: 'spring', stiffness: 340, damping: 31 } as const
function Count({ value }: { value: number }) {
  const reduce = useReducedMotion()
  return <motion.span className="animated-count" key={value} initial={reduce ? false : { scale: .8 }} animate={{ scale: 1 }} transition={layoutSpring}>{value}</motion.span>
}
function Heading({ title, icon, action }: { title: string; icon: GlyphName; action?: React.ReactNode }) {
  return <header className="page-heading"><IconTile><Glyph name={icon} /></IconTile><h1>{title}</h1>{action}</header>
}
function App() {
  const reduce = useReducedMotion()
  const [page, setPage] = useState<Page>(readPage)
  const [menu, setMenu] = useState(false)
  const [voice, setVoice] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const [bots, setBots] = useLocal('bots', [initialBot])
  const [botIndex, setBotIndex] = useLocal('bot-index', 0)
  const [model, setModel] = useLocal('model', 'claude-pro')
  const [routing, setRouting] = useLocal('routing', defaultRouting)
  const [permissions, setPermissions] = useLocal('permissions', defaultPermissions)
  const [configured, setConfigured] = useLocal('configured', false)
  const [proConnected, setProConnected] = useLocal('pro-connected', false)
  const [connected, setConnected] = useLocal<ChannelId[]>('channels', [])
  const [missions, setMissions] = useLocal('missions', [example])
  const [current, setCurrent] = useLocal('mission-id', example.id)
  const [results, setResults] = useLocal<Record<string, string | { choice: string; time: number }>>('results', {})
  const [automations, setAutomations] = useLocal('automations', initialAutomations)
  const [feed, setFeed] = useLocal('feed', initialFeed)
  const [goal, setGoal] = useState('')
  const [missionModel, setMissionModel] = useState('')
  const [missionMode, setMissionMode] = useState<MissionMode>('standard')
  const [missionOutput, setMissionOutput] = useState<Output>('Chat')
  const [botForm, setBotForm] = useState(false)
  const [notice, setNotice] = useState('')
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [automationTemplate, setAutomationTemplate] = useState<AutomationTemplate | null>(null)
  const bot = bots[botIndex] ?? initialBot
  const mission = missions.find(item => item.id === current) ?? missions[0]
  const plans = missions.map(item => [item.id, missionPlan(item, clock, results)] as const)
  const plan = plans.find(([id]) => id === mission.id)![1]
  const decisions = [...initialDecisions.map(decision => ({ ...decision, result: readChoice(results[decision.id]) })), ...plans.flatMap(([, item]) => item.requests)]
  const pending = decisions.filter(decision => !decision.result).sort((a, b) => urgency[a.type] - urgency[b.type])
  const blocked = permissionIssue(missionMode, permissions)
  const selectedPage = pages.find(item => item.id === page)!
  useEffect(() => {
    const read = () => { setPage(readPage()); setMenu(false); setVoice(false) }
    window.addEventListener('hashchange', read)
    const tick = window.setInterval(() => setClock(Date.now()), 400)
    return () => { window.removeEventListener('hashchange', read); window.clearInterval(tick) }
  }, [])
  useEffect(() => {
    const known = new Set(feed.map(entry => entry.id))
    const events = missions.flatMap(item => {
      if (!item.started) return []
      const run = missionPlan(item, clock, results)
      const changes: Entry[] = run.changes.map((change, index) => ({
        id: item.id + '-replan-' + index, time: item.started + replanAt, kind: 'mission',
        title: 'Plan actualizado · v1 → v2', detail: change,
      }))
      const requests: Entry[] = run.requests.filter(request => !request.result).map(request => ({
        id: request.id + '-ready', time: clock, kind: 'decision', title: request.title, detail: item.goal + ' · A la espera de tu respuesta',
      }))
      return [...changes, ...requests].filter(entry => !known.has(entry.id))
    })
    if (events.length) setFeed(items => [...items, ...events].sort((a, b) => b.time - a.time))
  }, [clock, missions, feed, results, setFeed])
  function navigate(destination: Page) {
    window.location.hash = destination
    setPage(destination)
    setMenu(false)
    setVoice(false)
    window.scrollTo({ top: 0 })
  }
  function record(kind: Entry['kind'], title: string, detail: string) {
    setFeed(items => [{ id: uid(), time: Date.now(), kind, title, detail }, ...items])
  }
  function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!goal.trim() || blocked) return
    const item: Mission = { id: uid(), bot: bot.name, goal: goal.trim(), model: missionModel || model, started: Date.now(), mode: missionMode, output: missionOutput, routing }
    setMissions(items => [item, ...items])
    setCurrent(item.id)
    setClock(item.started)
    setGoal('')
    record('mission', 'Misión iniciada', item.goal + ' · ' + modelName(item.model))
    navigate('mision')
  }
  function preset(mode: keyof typeof demos) {
    setGoal(demos[mode])
    setMissionMode(mode)
    setMissionOutput(mode === 'professional' ? 'Lienzo' : 'Chat')
  }
  function connectPro() { setProConnected(true); setModel('claude-pro') }
  function toggleChannel(channel: ChannelId) {
    setConnected(items => items.includes(channel) ? items.filter(item => item !== channel) : [...items, channel])
  }
  function closeWelcome(finish: boolean) {
    if (finish) setConfigured(true)
    setWelcomeOpen(false)
  }
  function chooseTemplate(template: Template) {
    if ('automation' in template) {
      setAutomationTemplate(template.automation)
      navigate('automatizaciones')
    } else {
      setGoal(template.goal)
      setMissionMode('professional')
      setMissionOutput('Lienzo')
      requestAnimationFrame(() => document.getElementById('goal')?.focus())
    }
  }
  function resolve(decision: Decision, result: string) {
    const time = Date.now()
    setClock(time)
    setResults(previous => ({ ...previous, [decision.id]: { choice: result, time } }))
    setNotice('Respuesta registrada: ' + result)
    record('decision', result, decision.title)
  }
  function createBot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name')).trim()
    const objective = String(data.get('objective')).trim()
    if (!name || !objective) return
    setBots(items => [...items, { name, goal: objective }])
    setBotIndex(bots.length)
    setBotForm(false)
    record('mission', 'Bot creado', name + ' · ' + objective)
  }

  return <div className="app">
    <aside className={'sidebar ' + (menu ? 'open' : '')}>
      <a className="brand" aria-label="Nexo · Inicio" href="#inicio" onClick={() => navigate('inicio')}><Glyph name="nexo" /></a>
      <LayoutGroup><nav aria-label="Menú principal">{pages.map(item => <a href={'#' + item.id} key={item.id} onClick={() => navigate(item.id)} aria-label={item.name} aria-current={item.id === page ? 'page' : undefined} className="nav-item">{item.id === page && <motion.span layoutId="nav-indicator" className="nav-active" transition={layoutSpring} />}<Glyph name={item.icon} /><span className="nav-tooltip" aria-hidden="true">{item.name}</span>{item.id === 'atencion' && pending.length > 0 && <small aria-hidden="true"><Count value={pending.length} /></small>}</a>)}</nav></LayoutGroup>
      <div className="sidebar-foot" title="Simulación local"><span className="sim-dot" /><span className="sr-only">Simulación local</span></div>
    </aside>
    <div className="shell">
      <div className="topbar">
        <div><button className="icon-btn mobile-menu" aria-label={menu ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X size={19} /> : <Menu size={19} />}</button><span className="crumb">Espacio</span><strong>Principal</strong><div className="voice"><button className="icon-btn voice-toggle" aria-label="Información sobre voz" aria-expanded={voice} onClick={() => setVoice(!voice)}><Mic size={18} strokeWidth={1.65} /></button>{voice && <motion.div className="voice-note motion-halo" role="status" initial={reduce ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }}><span className="voice-wave" aria-hidden="true">{Array.from({ length: 11 }, (_, index) => <i key={index} style={{ animationDelay: index * 35 + 'ms' }} />)}</span>Micrófono no disponible en la demo.</motion.div>}</div></div>
        <div><label className="workspace"><span className="sr-only">Asistente activo</span><select value={botIndex} onChange={event => setBotIndex(Number(event.target.value))}>{bots.map((item, index) => <option key={index} value={index}>{item.name}</option>)}</select></label><button className="button secondary compact top-new" onClick={() => { navigate('inicio'); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }}><Plus size={16} /> Nueva misión</button></div>
      </div>
      <motion.main key={page} initial={reduce ? false : { opacity: 0, y: 10, filter: 'blur(4px)' }} animate={reduce ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: .30, ease: [0.22, 1, 0.36, 1] }} className={'content ' + (page === 'inicio' ? 'content-home' : '')} aria-label={selectedPage.name}>
        {page === 'inicio' && <div className="dashboard">
          <section className="surface agenda-column" aria-label="Agenda">
            <div className="dashboard-heading"><Glyph name="agenda" size={20} /><h2>Agenda</h2></div>
            <div className="agenda-nav">
              <a className="agenda-row textured" href="#atencion" onClick={() => navigate('atencion')}><Glyph name="attention" size={20} /><span>Necesita tu atención</span><b><Count value={pending.length} /></b><ChevronRight size={16} /></a>
              <a className="agenda-row" href="#automatizaciones" onClick={() => navigate('automatizaciones')}><Glyph name="agenda" size={20} /><span>Programadas</span><b><Count value={automations.filter(item => item.kind === 'Horario' && item.active).length} /></b><ChevronRight size={16} /></a>
              <a className="agenda-row" href="#mision" onClick={() => navigate('mision')}><Glyph name="mission" size={20} /><span>Todas las misiones</span><b><Count value={missions.length} /></b><ChevronRight size={16} /></a>
            </div>
            <Agenda clock={clock} automations={automations} />
          </section>
          <section className="surface dashboard-main">
          <div className="dashboard-heading"><Glyph name="target" /><h1>Mis objetivos</h1></div>
          <form className="composer" onSubmit={launch}>
            <label htmlFor="goal" className="sr-only">¿Qué quieres conseguir?</label>
            <motion.div layout="size" transition={layoutSpring} className="quick-entry textured"><Plus size={23} strokeWidth={1.5} aria-hidden="true" /><textarea id="goal" rows={1} value={goal} maxLength={900} onChange={event => setGoal(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (goal.trim() && !blocked) event.currentTarget.form?.requestSubmit()
              }
            }} aria-describedby="enter-hint" placeholder="Añade un objetivo…" required /><span className="enter-hint" aria-hidden="true"><kbd>↵</kbd> ENTER</span><span className="sr-only" id="enter-hint">Pulsa Enter para iniciar la misión o Mayús y Enter para una línea nueva.</span></motion.div>
            <div className="compose-actions"><div className="mission-options"><label>Resultado <select value={missionOutput} onChange={event => setMissionOutput(event.target.value as Output)}>{outputs.map(output => <option key={output}>{output}</option>)}</select></label><details className="advanced"><summary>Más opciones</summary><div><label>Tipo de encargo <select value={missionMode} onChange={event => setMissionMode(event.target.value as MissionMode)}>{modes.map(mode => <option value={mode.id} key={mode.id}>{mode.label}</option>)}</select></label><label>Modelo <select value={missionModel} onChange={event => setMissionModel(event.target.value)}><option value="">Predeterminado: {modelName(model)}</option>{models.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label></div></details></div><button className="button primary" disabled={!goal.trim() || !!blocked}>Iniciar misión <ArrowRight size={17} /></button></div>
            {blocked && <p className="callout" role="status">{blocked} <button className="text-link" type="button" onClick={() => setWelcomeOpen(true)}>Revisar permisos</button></p>}
          </form>
          <Welcome configured={configured} open={welcomeOpen} setOpen={setWelcomeOpen} close={closeWelcome} choose={chooseTemplate} proConnected={proConnected} connectPro={connectPro} permissions={permissions} setPermissions={setPermissions} connected={connected} toggle={toggleChannel} />
          <details className="home-group" open><summary><ChevronDown size={17} /><span className="group-title">Plantillas</span><span className="badge">{templates.length}</span></summary>
          <TemplateList choose={chooseTemplate} />
          <details className="more-examples"><summary>Más ideas</summary><div className="prompt-row"><button className="suggestion demo-prompt" onClick={() => preset('personal')}>Registrarme y comprar una entrada <ArrowUpRight size={13} /></button>{prompts.map(prompt => <button className="suggestion" key={prompt} onClick={() => { setGoal(prompt); setMissionMode('standard'); setMissionOutput('Chat') }}>{prompt} <ArrowUpRight size={13} /></button>)}</div></details>
          </details>
          <div className="section-title"><h2>Resumen</h2><button className="button secondary" onClick={() => setBotForm(!botForm)}><Glyph name="nexo" /> {botForm ? 'Cerrar formulario' : 'Crear bot'}</button></div>
          {botForm && <form className="panel form-stack" onSubmit={createBot}><h3>Nuevo bot</h3><label>Nombre<input name="name" required maxLength={60} placeholder="Ej. Nexo de calidad" /></label><label>Objetivo permanente<textarea name="objective" required maxLength={300} placeholder="¿De qué debe hacerse cargo este bot?" /></label><button className="button primary">Crear bot</button></form>}
          <div className="home-grid">
            <article className="panel overview"><div className="over-icon purple"><Glyph name="mission" /></div><div className="overview-copy"><div className="eyebrow">MISIÓN RECIENTE</div><h3>{missions[0].goal}</h3></div><button className="icon-btn" aria-label="Ver misión reciente" onClick={() => { setCurrent(missions[0].id); navigate('mision') }}><ArrowUpRight size={20} /></button></article>
            <article className="panel overview"><div className="over-icon amber"><Glyph name="attention" size={20} /></div><div className="overview-copy"><div className="eyebrow">ATENCIÓN</div><h3>{pending.length} {pending.length === 1 ? 'respuesta pendiente' : 'respuestas pendientes'}</h3></div><button className="icon-btn" aria-label="Ir a la bandeja" onClick={() => navigate('atencion')}><ArrowUpRight size={20} /></button></article>
          </div>
          </section>
        </div>}
        {page === 'mision' && <>
          <Heading title="Misiones" icon="mission" />
          <div className="panel mission-picker"><label>Misión <select value={mission.id} onChange={event => setCurrent(event.target.value)}>{missions.map(item => <option value={item.id} key={item.id}>{item.goal.slice(0, 85)}</option>)}</select></label><Badge tone="purple">{modelName(mission.model)}</Badge></div>
          <MissionDetails key={mission.id} mission={mission} plan={plan} openAttention={() => navigate('atencion')} />
        </>}
        {page === 'atencion' && <>
          <Heading title="Necesita tu atención" icon="attention" />
          <div className="sr-only" role="status">{notice}</div>
          <details className="surface queue-group" open><summary><ChevronDown size={17} /><span className="group-title">Pendientes</span><Badge><Count value={pending.length} /></Badge></summary><div className="stack">{pending.length === 0 && <div className="panel empty"><Check size={22} /> No hay decisiones pendientes.</div>}<AnimatePresence mode="popLayout">{pending.map((decision, index) => <DecisionCard key={decision.id} decision={decision} resolve={resolve} index={index} />)}</AnimatePresence></div></details>
          <details className="surface queue-group"><summary><ChevronDown size={17} /><span className="group-title">Respondidas</span><Badge><Count value={decisions.length - pending.length} /></Badge></summary><div className="stack">{decisions.length === pending.length && <div className="panel empty">Sin respuestas.</div>}{decisions.filter(decision => decision.result).map(decision => <DecisionCard key={decision.id} decision={decision} resolve={resolve} />)}</div></details>
        </>}
        {page === 'automatizaciones' && <AutomationPage items={automations} update={setAutomations} record={record} template={automationTemplate} clearTemplate={() => setAutomationTemplate(null)} feed={feed.filter(entry => entry.kind === 'automation')} />}
        {page === 'canales' && <>
          <Heading title="Canales" icon="channels" />
          <section className="panel settings"><WebChannel /><ChannelList connected={connected} toggle={toggleChannel} /><p className="callout">Conexiones simuladas.</p></section>
        </>}
        {page === 'actividad' && <>
          <Heading title="Actividad" icon="activity" />
          <Timeline entries={feed} />
        </>}
        {page === 'ajustes' && <>
          <Heading title="Ajustes" icon="settings" />
          <div className="stack"><section className="panel settings"><h2>Modelos</h2><p>Modelos simulados.</p><fieldset>{models.map(item => <label className="settings-row" key={item.id}><span><strong>{item.name}</strong><small>{item.text}</small></span><input type="radio" name="default-model" checked={model === item.id} value={item.id} onChange={() => setModel(item.id)} /></label>)}</fieldset></section>
          <section className="panel settings quota"><div className="card-top"><h2>Claude Pro</h2>{proConnected ? <Badge tone="green">Conectado en la demo</Badge> : <button className="button secondary compact" onClick={() => { setWelcomeOpen(true); navigate('inicio') }}>Iniciar sesión con Claude</button>}</div><p>Cuota simulada.</p><div className="quota-grid"><label>Ventana de 5 horas <strong>{routing.exhausted ? 0 : 62}% restante</strong><progress aria-label="Cuota simulada de cinco horas" max={100} value={routing.exhausted ? 0 : 62} /><small>Reinicio de ejemplo: 16:00</small></label><label>Ventana semanal <strong>38% restante</strong><progress aria-label="Cuota semanal simulada" max={100} value={38} /><small>Reinicio de ejemplo: lunes, 09:00</small></label></div>
          <div className="quota-controls"><label><input type="checkbox" checked={routing.exhausted} onChange={event => setRouting(previous => ({ ...previous, exhausted: event.target.checked }))} /> Simular cuota agotada</label><label>Si se agota <select value={routing.fallback} onChange={event => setRouting(previous => ({ ...previous, fallback: event.target.value as Routing['fallback'] }))}><option value="wait">Esperar al reinicio (sin gasto)</option><option value="claude-vertex">Autorizar Claude en Vertex AI</option><option value="gemini">Autorizar Gemini en Vertex AI</option></select></label></div><p className="callout">Solo para misiones nuevas. Vertex AI se factura aparte.</p></section>
          <section className="panel settings"><div className="card-top"><div><h2>Permisos</h2></div><button className="button secondary" onClick={() => { setWelcomeOpen(true); navigate('inicio') }}>Abrir configuración</button></div></section>
          <section className="panel settings"><details><summary>Ver integraciones técnicas</summary>{['Webhook / Pub/Sub · eventos entrantes', 'Cloud Monitoring · métricas'].map(item => <div className="settings-row" key={item}><strong>{item}</strong><Badge>Sin conectar</Badge></div>)}</details></section>
          <section className="panel settings"><h2>Bot activo</h2><div className="settings-row"><span><strong>{bot.name}</strong><small>{bot.goal}</small></span><Badge tone="purple">Local</Badge></div></section></div>
        </>}
      </motion.main>
      <footer className="footer">Nexo <span>Demo local</span></footer>
    </div>
  </div>
}
const DecisionCard = forwardRef<HTMLElement, { decision: Decision; resolve: (decision: Decision, result: string) => void; index?: number }>(function DecisionCard({ decision, resolve, index = 0 }, ref) {
  const reduce = useReducedMotion()
  const present = useIsPresent()
  return <motion.article ref={ref} inert={!present} layout="position" initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0, scale: .96, filter: 'blur(3px)' }} transition={{ opacity: { duration: .22, delay: Math.min(index, 5) * .032 }, layout: layoutSpring, default: { duration: .24 } }} className="panel decision-card"><div className={'over-icon ' + (decision.type === 'Bloqueo' ? 'amber' : 'purple')}><Glyph name={decision.result ? 'check' : 'attention'} size={20} /></div><div className="decision-copy"><Badge tone={decision.type === 'Bloqueo' ? 'amber' : 'purple'}>{decision.type}</Badge><h3>{decision.title}</h3><details className="inline-detail"><summary>Ver contexto</summary><p>{decision.detail}</p><small>{decision.evidence}</small></details></div><div className="decision-actions">{decision.result ? <Badge tone="green"><Check size={14} /> {decision.result}</Badge> : decision.alternatives.map((item, index) => <button className={'button ' + (index ? 'primary' : 'secondary')} key={item} onClick={event => { event.currentTarget.closest('.queue-group')?.querySelector('summary')?.focus(); resolve(decision, item) }}>{item}</button>)}</div></motion.article>
})
function Timeline({ entries }: { entries: Entry[] }) {
  const icons = { automation: 'automation', mission: 'mission', decision: 'check' } as const
  return <div className="panel timeline">{entries.map(entry => { return <article key={entry.id}><IconTile><Glyph name={icons[entry.kind]} size={18} /></IconTile><div><strong>{entry.title}</strong><details className="inline-detail"><summary>Detalle</summary><p>{entry.detail}</p></details></div><time>{stamp(entry.time)}</time></article> })}</div>
}
const automationHints = {
  Horario: { source: 'Frecuencia y zona horaria', hint: 'Ej. cada lunes a las 09:00 · Europe/Madrid', condition: 'Límite o filtro' },
  Evento: { source: 'Emisor o canal', hint: 'Ej. Slack · #soporte', condition: 'Evento que activa la regla' },
  Monitor: { source: 'Dato y frecuencia', hint: 'Ej. p95 de catálogo · cada 15 min', condition: 'Umbral o condición de aviso' },
}
function AutomationPage({ items, update, record, feed, template, clearTemplate }: { items: Automation[]; update: React.Dispatch<React.SetStateAction<Automation[]>>; record: (kind: Entry['kind'], title: string, detail: string) => void; feed: Entry[]; template: AutomationTemplate | null; clearTemplate: () => void }) {
  const reduce = useReducedMotion()
  const [form, setForm] = useState(!!template)
  const [kind, setKind] = useState<AutomationKind>(template?.kind ?? 'Horario')
  const [draft, setDraft] = useState<Automation | null>(null)
  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const read = (name: string) => String(data.get(name)).trim()
    const candidate = { id: uid(), kind, title: read('title'), instruction: read('instruction'), source: read('source'), condition: read('condition'), active: true }
    if (!candidate.title || !candidate.instruction || !candidate.source || !candidate.condition) return
    setDraft(candidate)
  }
  function save() {
    if (!draft) return
    update(previous => [draft, ...previous])
    record('automation', 'Automatización creada: ' + draft.title, draft.kind + ' · ' + draft.source)
    setDraft(null)
    setForm(false)
    clearTemplate()
  }
  return <>
    <Heading title="Automatizaciones" icon="automation" action={<button className="button primary" onClick={() => { if (form) clearTemplate(); setForm(!form); setDraft(null) }}>{form ? <X size={16} /> : <Plus size={16} />} {form ? 'Cancelar' : 'Nueva regla'}</button>} />
    {form && <div className="panel form-stack automation-form">{draft ? <><h3>Revisar antes de activar</h3><Badge tone="purple">{draft.kind}</Badge><p><strong>{draft.title}</strong> · {draft.instruction}</p><p>{draft.source} · {draft.condition}</p><p className="callout">No se ejecuta fuera de la demo.</p><button className="button primary" onClick={save}>Activar en la demo <Check size={16} /></button></> : <form className="form-stack inner" onSubmit={preview}><label>Cuándo debe hacerse<select value={kind} onChange={event => setKind(event.target.value as AutomationKind)}>{Object.keys(automationHints).map(value => <option key={value}>{value}</option>)}</select></label><label>Nombre<input name="title" required maxLength={80} placeholder="Ej. Resumen semanal" defaultValue={template?.title} /></label><label>¿Qué quieres que haga Nexo?<textarea name="instruction" required maxLength={400} placeholder="Descríbelo con tus palabras." defaultValue={template?.instruction} /></label><div className="form-row"><label>{automationHints[kind].source}<input name="source" required placeholder={automationHints[kind].hint} defaultValue={template?.source} /></label><label>{automationHints[kind].condition}<input name="condition" required placeholder="Indica cuándo se debe ejecutar" defaultValue={template?.condition} /></label></div><button className="button primary">Revisar regla <ArrowRight size={16} /></button></form>}</div>}
    <div className="auto-grid">{items.map((item, index) => { const icon = item.kind === 'Horario' ? 'clock' : item.kind === 'Evento' ? 'automation' : 'activity'; return <motion.article layout="position" initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .28, delay: Math.min(index, 5) * .04 }} className="panel auto-card" key={item.id}><div className="card-top"><IconTile><Glyph name={icon} size={20} /></IconTile><Badge tone={item.active ? 'green' : ''}>{item.active ? 'Activa' : 'En pausa'}</Badge></div><div className="eyebrow">{item.kind}</div><h3>{item.title}</h3><details className="inline-detail auto-detail"><summary>Ver regla</summary><p>{item.instruction}</p><div className="automation-source"><strong>{item.source}</strong><small>{item.condition}</small></div></details><div className="auto-actions"><button className="button secondary compact" onClick={() => { update(previous => previous.map(rule => rule.id === item.id ? { ...rule, active: !rule.active } : rule)); record('automation', (item.active ? 'Regla pausada: ' : 'Regla reanudada: ') + item.title, item.source) }}>{item.active ? 'Pausar' : 'Reanudar'}</button><button className="button primary compact" disabled={!item.active} onClick={() => record('automation', 'Disparador simulado: ' + item.title, item.source + ' · ' + item.instruction)}>Simular</button></div></motion.article> })}</div>
    <div className="section-title"><h2>Historial</h2></div><Timeline entries={feed} />
  </>
}
createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user"><Connected demo={<App />} /></MotionConfig>)
