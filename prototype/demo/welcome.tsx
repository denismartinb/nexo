import { useState, type FormEvent } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, ArrowRight, Check, ChevronRight, X } from 'lucide-react'
import { Glyph, IconTile } from '../src/glyph'
import { demos } from './mission-plan'
import type { AutomationKind, Permissions } from './simulation'

export const channels = [
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'telegram', name: 'Telegram' },
  { id: 'email', name: 'Correo' },
  { id: 'slack', name: 'Slack' },
] as const
export type ChannelId = typeof channels[number]['id']
export type AutomationTemplate = { kind: AutomationKind; title: string; instruction: string; source: string; condition: string }
export type Template = { name: string } & ({ goal: string } | { automation: AutomationTemplate })
export const templates: Template[] = [
  { name: 'Crear mi web', goal: demos.professional },
  { name: 'Revisar mi correo cada mañana', automation: { kind: 'Horario', title: 'Resumen de mi correo', instruction: 'Resume los correos importantes. No respondas a nadie.', source: 'Cada día a las 09:00 · Europe/Madrid', condition: 'Un resumen por día' } },
  { name: 'Avísame si baja el precio de…', automation: { kind: 'Monitor', title: 'Aviso de precio', instruction: 'Comprueba el precio y avísame cuando baje. No compres nada.', source: '', condition: '' } },
]
type Connections = { connected: ChannelId[]; toggle: (id: ChannelId) => void }
const steps = ['Tu cuenta', 'Qué puede hacer', 'Dónde te avisa', 'Tu primer objetivo']
const demoClaudeCode = 'NEXO-DEMO'

function ClaudeSignIn({ connected, connect }: { connected: boolean; connect: () => void }) {
  const [step, setStep] = useState<'start' | 'authorize' | 'code'>('start')
  const [invalid, setInvalid] = useState(false)
  const reduce = useReducedMotion()
  const stage = connected ? 'connected' : step

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const input = form.elements.namedItem('demo-code') as HTMLInputElement
    const valid = input.value.trim() === demoClaudeCode
    form.reset()
    setInvalid(!valid)
    if (valid) connect()
    else input.focus()
  }

  return <motion.div key={stage} className="wizard-body" initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .22 }}>
    {stage === 'start' && <button type="button" className="button primary" onClick={() => setStep('authorize')}>Iniciar sesión con Claude</button>}
    {stage === 'authorize' && <button type="button" className="button secondary" autoFocus onClick={() => setStep('code')}>Abrir claude.ai <ArrowRight size={15} /></button>}
    {stage === 'code' && <form className="claude-code" onSubmit={submit}>
      <p className="wizard-hint" id="claude-demo-hint">Demo: usa <strong>{demoClaudeCode}</strong>. No pegues un código real.</p>
      <label htmlFor="claude-demo-code">Pega el código</label>
      <div className="claude-code-row">
        <input id="claude-demo-code" name="demo-code" autoFocus autoComplete="off" spellCheck={false} required aria-invalid={invalid || undefined} aria-describedby={invalid ? 'claude-demo-hint claude-demo-error' : 'claude-demo-hint'} onChange={() => setInvalid(false)} />
        <button type="submit" className="button primary">Conectar <ArrowRight size={15} /></button>
      </div>
      {invalid && <p id="claude-demo-error" role="alert">Usa el código de la demo.</p>}
    </form>}
    {stage === 'connected' && <p className="claude-demo-state" role="status" tabIndex={-1} ref={element => { if (step === 'code') element?.focus() }}><Check size={16} /> Claude conectado en la demo</p>}
    {(stage === 'start' || stage === 'authorize') && <p className="wizard-hint">Inicio de sesión simulado. No se abrirá Claude.</p>}
  </motion.div>
}

export function ChannelList({ connected, toggle }: Connections) {
  return <div className="channel-list">{channels.map(channel => {
    const active = connected.includes(channel.id)
    return <article className="channel-row" key={channel.id}><IconTile><Glyph name={channel.id} size={18} /></IconTile><div><strong>{channel.name}</strong>{active && <span className="badge green">Simulado</span>}</div><button className="button secondary compact" aria-label={(active ? 'Desconectar ' : 'Conectar ') + channel.name} onClick={() => toggle(channel.id)}>{active ? 'Desconectar' : 'Conectar'}</button></article>
  })}</div>
}

export function TemplateList({ choose, items = templates }: { choose: (template: Template) => void; items?: Template[] }) {
  return <div className="templates">{items.map(template => <button className="template-card" key={template.name} onClick={() => choose(template)}><Glyph name={'goal' in template ? 'target' : template.automation.kind === 'Horario' ? 'clock' : 'activity'} size={18} /><span><strong>{template.name}</strong></span><ChevronRight size={16} /></button>)}</div>
}

export function Welcome({ configured, open, setOpen, close, choose, proConnected, connectPro, permissions, setPermissions, connected, toggle }: Connections & {
  configured: boolean; open: boolean; setOpen: (open: boolean) => void; close: (finish: boolean) => void; choose: (template: Template) => void
  proConnected: boolean; connectPro: () => void; permissions: Permissions; setPermissions: (permissions: Permissions) => void
}) {
  const [step, setStep] = useState(0)
  const reduce = useReducedMotion()
  if (!open) return configured ? null : <section className="panel welcome-banner"><IconTile><Glyph name="nexo" /></IconTile><div><strong>Configura Nexo</strong></div><button className="button primary" onClick={() => { setStep(0); setOpen(true) }}>Configurar <ArrowRight size={16} /></button></section>
  return <motion.section className="panel wizard" aria-labelledby="welcome-title" initial={reduce ? false : { opacity: 0, y: 8, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: .26 }}>
    <div className="card-top"><div><div className="eyebrow">PASO {step + 1} DE 4</div><h2 id="welcome-title">{steps[step]}</h2></div><button className="icon-btn" aria-label="Cerrar configuración" onClick={() => close(false)}><X size={18} /></button></div>
    <ol className="wizard-steps">{steps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}><span>{index < step ? <Check size={13} /> : index + 1}</span>{label}</li>)}</ol>
    {step === 0 && <ClaudeSignIn connected={proConnected} connect={connectPro} />}
    {step === 1 && <div className="wizard-body"><p>Nexo pide permiso antes de comprar, publicar o enviar datos.</p><label className="permission-row"><input type="checkbox" checked={permissions.browse} onChange={event => setPermissions({ ...permissions, browse: event.target.checked })} /><span><strong>Leer y consultar información</strong><small>Consultar correos, páginas y documentos que tú autorices.</small></span></label><label className="permission-row"><input type="checkbox" checked={permissions.prepare} onChange={event => setPermissions({ ...permissions, prepare: event.target.checked })} /><span><strong>Preparar formularios y crear borradores</strong><small>Rellenar sin enviar o trabajar con una web de prueba.</small></span></label></div>}
    {step === 2 && <div className="wizard-body"><p>Conexiones simuladas.</p><ChannelList connected={connected} toggle={toggle} /></div>}
    {step === 3 && <div className="wizard-body"><TemplateList choose={template => { close(true); choose(template) }} /></div>}
    <div className="wizard-actions"><button className="button secondary" onClick={() => step > 0 ? setStep(step - 1) : close(false)}>{step > 0 && <ArrowLeft size={15} />}{step > 0 ? 'Atrás' : 'Ahora no'}</button><button className="button primary" onClick={() => step < 3 ? setStep(step + 1) : close(true)}>{step === 3 ? 'Terminar' : step === 0 && !proConnected ? 'Continuar sin conectar' : 'Continuar'} <ArrowRight size={15} /></button></div>
  </motion.section>
}

export function WebChannel() {
  return <article className="channel-row"><IconTile><Glyph name="home" size={18} /></IconTile><div><strong>Aplicación web</strong></div><span className="badge green">Disponible</span></article>
}
