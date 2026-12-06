import { useLayoutEffect, useRef, useState } from 'react'
import { animate, motion, useReducedMotion } from 'motion/react'
import { Glyph, IconTile } from '../src/glyph'
import { ArrowDown, ArrowUpRight, Check, ChevronDown, CircleAlert, FileText, GitFork, Globe, LockKeyhole, Maximize2, Monitor, Terminal, X } from 'lucide-react'
import { outputs, type MissionPlan, type Output } from './mission-plan'
import { modelName, type Mission } from './simulation'

const tone = (state: string) => state === 'Completado' ? 'green' : state === 'En curso' ? 'purple' : state === 'Necesita decisión' || state === 'Detenido' ? 'amber' : ''
const planSpring = { type: 'spring', stiffness: 265, damping: 29 } as const
function Chip({ label, color = '' }: { label: string; color?: string }) { return <span className={'badge ' + color}>{label}</span> }

export function MissionDetails({ mission, plan, openAttention }: { mission: Mission; plan: MissionPlan; openAttention: () => void }) {
  const reduce = useReducedMotion()
  const [output, setOutput] = useState<Output>(mission.output ?? 'Chat')
  const phases = [...new Set(plan.nodes.map(node => node.phase))]
  const pending = plan.requests.filter(request => !request.result)
  const completed = plan.nodes.filter(node => node.state === 'Completado').length
  const stopped = plan.nodes.some(node => node.state === 'Detenido')
  const status = plan.waiting ? 'En cola' : stopped ? 'Detenido' : completed === plan.nodes.length ? 'Completado' : pending.length ? 'Necesita decisión' : 'En ejecución'
  const running = plan.nodes.filter(node => node.state === 'En curso').map(node => node.title)
  return <>
    <section className="panel mission-summary" aria-label="Resumen de misión">
      <div className="mission-banner"><IconTile><Glyph name="nexo" /></IconTile><div><div className="eyebrow">{mission.bot}</div><h2>{mission.goal}</h2></div><Chip label={status} color={tone(status)} /></div>
      <div className="mission-summary-body">
        <div><div className="eyebrow">PLAN V{plan.version}</div><strong>{completed} de {plan.nodes.length} pasos</strong><div className="progress-track" role="progressbar" aria-label="Pasos completados" aria-valuemin={0} aria-valuenow={completed} aria-valuemax={plan.nodes.length}><motion.span className="progress-fill" initial={false} animate={{ width: (completed / Math.max(1, plan.nodes.length) * 100) + '%' }} transition={reduce ? { duration: 0 } : planSpring} /></div></div>
        <div><div className="eyebrow">AHORA</div><strong>{plan.waiting ? plan.route.reason : pending[0]?.title ?? (running.length ? running.join(' · ') : stopped ? 'Se conserva el trabajo ya hecho.' : completed === plan.nodes.length ? 'La salida está lista.' : 'Preparando el siguiente paso.')}</strong>{pending.length > 0 && <button className="button primary compact" onClick={openAttention}>Ver decisión <ArrowUpRight size={14} /></button>}</div>
      </div>
      {plan.changes.length > 0 && <motion.div className="replan-note motion-halo" role="status" initial={reduce ? false : { opacity: 0, scale: .975 }} animate={{ opacity: 1, scale: 1 }} transition={planSpring}><CircleAlert size={18} /><strong>Plan actualizado · corrección de contraste</strong></motion.div>}
      {!plan.waiting && plan.route.reason && <div className="replan-note"><CircleAlert size={18} /><div><strong>{modelName(plan.route.model)}</strong><p>{plan.route.reason}</p></div></div>}
    </section>

    <details className="panel mission-disclosure">
      <summary><Glyph name="mission" size={19} /><div><strong>Ver detalle técnico</strong></div><ChevronDown className="disclosure-caret" size={19} /></summary>
      <div className="graph" aria-label="Grafo de dependencias">
        <div className="plan-history"><div className="eyebrow">HISTORIAL DEL PLAN</div><p><strong>v1</strong> · Plan inicial de {plan.nodes.length - plan.changes.length} pasos</p>{plan.changes.map(change => <p key={change}><strong>v2</strong> · {change}</p>)}</div>
        {phases.map(phase => {
          const phaseNodes = plan.nodes.filter(node => node.phase === phase)
          return <section className="plan-phase" key={phase}><div className="phase"><ArrowDown size={16} /> {phase}</div><div className="plan-nodes">{phaseNodes.map(node => <motion.article className={'panel step-card' + (node.change ? ' motion-halo' : '')} key={node.id} layout="position" initial={node.change && !reduce ? { opacity: 0, scale: .96, y: 10 } : false} animate={{ opacity: 1, scale: 1, y: 0 }} transition={planSpring}><div className="step-heading"><div><div className="eyebrow">{node.role}</div><h3>{node.title}</h3></div><Chip label={node.state} color={tone(node.state)} /></div>{node.change && <p className="node-change"><Chip label="Replanificado" color="amber" /> {node.change}</p>}<p className="node-deps">{node.depends.length ? 'Depende de: ' + node.depends.map(id => plan.nodes.find(item => item.id === id)?.title).join(' · ') : 'Sin dependencias · puede iniciar en paralelo'}</p><p className="node-deps">Modelo: {modelName(plan.route.model)}{plan.route.model === 'claude-pro' ? ' · Sonnet (alias)' : ''}</p><div className="terminal" aria-label={'Registro de ' + node.title}><Terminal size={13} /> <span>REGISTRO SIMULADO</span><code>{node.state === 'En cola' ? plan.waiting ? '… esperando cuota' : '… esperando dependencias' : node.state === 'Necesita decisión' ? '… esperando aprobación' : node.state === 'Detenido' ? '× no se ejecuta' : node.logs[0]}</code>{node.state === 'Completado' && <code className="terminal-ok">{node.logs[1]}</code>}</div></motion.article>)}</div></section>
        })}
      </div>
    </details>
    {mission.mode && mission.mode !== 'standard' && <Operator mission={mission} plan={plan} />}
    <section className="panel outputs" aria-label="Salidas de misión">
      <div className="outputs-head"><h2>Resultados</h2><Chip label={mission.output ?? 'Chat'} color="purple" /></div>
      <div className="output-switch" role="group" aria-label="Tipo de salida">{outputs.map(item => <button key={item} aria-pressed={item === output} onClick={() => setOutput(item)}>{item}</button>)}</div>
      {output === 'Chat' && <div className="output-body mission-chat"><article><span>Tú · Encargo</span><p>{mission.goal}</p></article><article><span>Nexo · Actualización</span><p>{completed} de {plan.nodes.length} pasos completados. {plan.changes.length ? 'Añadí una corrección para que el botón de registro se lea mejor. ' : ''}{plan.waiting ? plan.route.reason : pending.length ? 'Necesito tu confirmación antes de continuar: ' + pending[0].title : stopped ? 'Detuve la acción rechazada. Los resultados previos siguen disponibles.' : completed === plan.nodes.length ? 'La salida de muestra está lista en Entregables.' : 'El trabajo continúa en la simulación.'}</p></article></div>}
      {output === 'Lienzo' && <Canvas mission={mission} latest={plan.nodes.some(node => node.id === 'a11y' && node.state === 'Completado') ? 2 : 1} />}
      {output === 'Entregables' && <Deliverables mission={mission} plan={plan} />}
    </section>
  </>
}

const browserFrames = {
  professional: [
    { step: 'Abrir el CMS', url: 'https://cms.estudio-norte.example/inicio', title: 'Estudio Norte CMS', rows: ['Mi espacio editorial', 'Crear espacio de prueba'] },
    { step: 'Registrar un espacio de prueba', url: 'https://cms.estudio-norte.example/registro', title: 'Nuevo espacio', rows: ['Nombre: Estudio Norte', 'Entorno: demostración'] },
    { step: 'Crear la web con el editor', url: 'https://cms.estudio-norte.example/editor/inicio', title: 'Editor de páginas', rows: ['Inicio · diseño aplicado', 'Servicios y contacto · borrador'] },
  ],
  personal: [
    { step: 'Leer correos, webs y documentos', url: 'https://correo.example/bandeja', title: 'Invitación: taller de fotografía', rows: ['Correo · Invitación recibida', 'Web · Plaza disponible', 'Documento · Condiciones leídas'] },
    { step: 'Completar los datos de registro', url: 'https://taller.example/registro', title: 'Registro al taller', rows: ['Nombre: Persona de ejemplo', 'Correo: demo@example.invalid'] },
    { step: 'Revisar la compra', url: 'https://taller.example/pago', title: 'Resumen del pedido', rows: ['Entrada al taller · 24 €', 'Sin datos de pago reales'] },
  ],
}
function Operator({ mission, plan }: { mission: Mission; plan: MissionPlan }) {
  const frames = browserFrames[mission.mode === 'professional' ? 'professional' : 'personal']
  const operator = plan.nodes.find(node => node.id === 'operate')
  const registered = plan.nodes.some(node => node.id === 'register' && node.state === 'Completado')
  const formStarted = plan.nodes.some(node => node.id === 'form' && ['En curso', 'Completado'].includes(node.state))
  const current = mission.mode === 'professional' ? operator?.state === 'Completado' ? 2 : operator?.state === 'En curso' ? 1 : 0 :
    registered ? 2 : formStarted ? 1 : 0
  const [chosen, setChosen] = useState<number | null>(null)
  const frame = frames[chosen ?? current]
  const status = mission.mode === 'professional' ? operator?.state ?? 'En cola' : plan.nodes.at(-1)?.state === 'Completado' ? 'Completado' : plan.nodes.some(node => node.state === 'Necesita decisión') ? 'Necesita decisión' : plan.nodes.at(-1)?.state === 'Detenido' ? 'Detenido' : 'En curso'
  return <details className="panel mission-disclosure operator">
    <summary><Monitor size={19} /><div><strong>Operador · {mission.mode === 'professional' ? 'Profesional' : 'Personal'}</strong><small>Acción actual: {status === 'En cola' ? 'En espera de la validación' : status === 'Detenido' ? 'Acción detenida' : status === 'Completado' ? 'Sesión simulada completada' : status === 'Necesita decisión' ? 'En espera de tu autorización' : frames[current].step}</small></div><ChevronDown className="disclosure-caret" size={19} /></summary>
    <div className="operator-body"><div className="browser-bar"><LockKeyhole size={14} /> <span>{frame.url}</span><Chip label="Frame simulado" /></div><div className="browser-frame"><Globe size={23} /><h3>{frame.title}</h3>{frame.rows.map(row => <p key={row}>{row}</p>)}</div><div className="browser-steps" role="group" aria-label="Frames del operador">{frames.map((item, index) => <button className="button secondary compact" aria-pressed={(chosen ?? current) === index} key={item.step} onClick={() => setChosen(index)}>{index + 1}. {item.step}</button>)}{chosen !== null && <button className="button secondary compact" onClick={() => setChosen(null)}>Seguir acción actual</button>}</div></div>
  </details>
}

const escape = (text: string) => text.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character)
function artifact(mission: Mission, version: number) {
  const policy = document.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"
  const pro = mission.mode === 'professional'
  const label = pro ? 'Estudio Norte / Portafolio' : 'Nexo / Resultado de muestra'
  const headline = pro ? 'Diseño para espacios que se viven.' : 'Un objetivo, una salida.'
  const intro = pro ? 'Arquitectura e interiores que combinan materiales honestos, luz natural y atención al detalle.' : escape(mission.goal)
  const cards = pro ? ['Arquitectura', 'Interiores', 'Consultoría'] : ['Alcance', 'Evidencia', 'Siguientes pasos']
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${policy.outerHTML}<title>${label}</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f4f1e9;color:#1d2c27;font:16px system-ui}main{padding:clamp(18px,5vw,56px);max-width:1000px;margin:auto}header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #cecec3;padding-bottom:13px;font-size:12px;font-weight:700;letter-spacing:.13em;text-transform:uppercase;gap:12px}h1{font:clamp(32px,7vw,68px)/.98 Georgia,serif;font-weight:400;letter-spacing:-.055em;margin:25px 0 10px;max-width:650px}p{max-width:620px;margin:8px 0 16px}a{display:inline-block;padding:9px 13px;color:${version === 2 ? '#fff' : '#535951'};background:${version === 2 ? '#274b3a' : '#cdd2c6'};border-radius:3px;text-decoration:none;font-size:13px;font-weight:700}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin-top:22px}.cards div{border:1px solid #d5d3c8;padding:12px}.cards small{display:block;margin-bottom:3px;color:#496153}small{font-size:11px}
    </style></head><body><main><header><span>${label}</span><span>Vista previa · v${version}</span></header><h1>${headline}</h1><p>${intro}</p><a href="#secciones">${pro ? 'Explorar servicios' : 'Ver secciones'}</a><section class="cards" id="secciones">${cards.map((title, index) => `<div><small>0${index + 1}</small>${title}</div>`).join('')}</section></main></body></html>`
}
function Canvas({ mission, latest }: { mission: Mission; latest: number }) {
  const [version, setVersion] = useState<number | null>(null)
  const selected = version ?? latest
  const dialog = useRef<HTMLDialogElement>(null)
  const [expanded, setExpanded] = useState(false)
  const srcDoc = artifact(mission, selected)
  const preview = useRef<HTMLIFrameElement>(null)
  const origin = useRef<DOMRect | null>(null)
  const reduce = useReducedMotion()
  function expand() {
    const panel = dialog.current
    if (!panel) return
    origin.current = preview.current?.getBoundingClientRect() ?? null
    panel.showModal()
    setExpanded(true)
  }
  useLayoutEffect(() => {
    const panel = dialog.current
    const from = origin.current
    if (!expanded || !panel || !from || reduce) return
    const to = panel.getBoundingClientRect()
    if (!to.width || !to.height) return
    const animation = animate(panel, { x: [from.left - to.left, 0], y: [from.top - to.top, 0], scaleX: [from.width / to.width, 1], scaleY: [from.height / to.height, 1], opacity: [.65, 1] }, planSpring)
    return () => { animation.cancel() }
  }, [expanded, reduce])
  return <div className="output-body"><div className="canvas-toolbar"><label>Versión <select value={version ?? 'latest'} onChange={event => setVersion(event.target.value === 'latest' ? null : Number(event.target.value))}><option value="latest">Actual · v{latest}</option>{Array.from({ length: latest }, (_, index) => <option key={index} value={index + 1}>v{index + 1}{index === 0 ? ' · inicial' : ' · contraste revisado'}</option>)}</select></label><button className="button secondary compact" onClick={expand}><Maximize2 size={14} /> Pantalla completa</button></div><iframe ref={preview} className="canvas-frame" sandbox="" title={'Vista previa del artefacto v' + selected} srcDoc={srcDoc} /><p className="canvas-caption">Vista de muestra aislada.</p><dialog className="canvas-dialog" ref={dialog} onClose={() => setExpanded(false)} aria-labelledby="canvas-dialog-title"><div className="canvas-toolbar"><strong id="canvas-dialog-title">Lienzo · versión {selected}</strong><button className="button secondary compact" onClick={() => dialog.current?.close()}><X size={16} /> Cerrar</button></div>{expanded && <iframe className="canvas-frame" sandbox="" title={'Lienzo ampliado v' + selected} srcDoc={srcDoc} />}</dialog></div>
}
function Deliverables({ mission, plan }: { mission: Mission; plan: MissionPlan }) {
  const pro = mission.mode === 'professional'
  const isDone = (id: string) => plan.nodes.some(node => node.id === id && node.state === 'Completado')
  const domain = plan.requests.find(request => request.id === mission.id + '-domain')?.result
  const published = isDone('publish')
  const document = 'Objetivo: ' + mission.goal + '\nPlan v' + plan.version + '\n' + plan.nodes.map(node => node.title + ': ' + node.state).join('\n')
  return <div className="output-body deliverable-list">{pro && <>
    <div><GitFork size={19} /><span><strong>Pull request de muestra</strong><small>{isDone('code') ? 'PR #42 · CMS y plantilla; sin repositorio conectado' : 'Pendiente de compilación'}</small></span><Chip label={isDone('code') ? 'Simulada' : 'Pendiente'} /></div>
    <div><Globe size={19} /><span><strong>URL de publicación</strong><small>{published ? domain === 'Aprobar compra' ? 'https://estudio-norte.example' : 'https://estudio-norte.preview.example' : 'Solo vista previa privada mientras no se apruebe la publicación'}</small></span><Chip label={published ? 'Publicación simulada' : 'No publicada'} color={published ? 'green' : ''} /></div>
  </>}<div><FileText size={19} /><span><strong>Informe de la misión</strong><small>Documento de muestra con el estado de los pasos</small></span><a className="button secondary compact" download="informe-nexo.txt" href={'data:text/plain;charset=utf-8,' + encodeURIComponent(document)}><Check size={15} /> Descargar</a></div></div>
}
