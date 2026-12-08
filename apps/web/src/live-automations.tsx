import { useState } from 'react'
import type { FormEvent } from 'react'
import type { RoutineDisplay, RoutineDisplayResult } from '@nexo/contracts'
import { Glyph, IconTile } from './glyph'

type LegacyTrigger = { kind: 'schedule'; everyMinutes: number } | { kind: 'webhook' } |
  { kind: 'monitor'; everyMinutes: number; url: string; format: 'json' | 'html'; path: string; expected: string }
type Trigger = LegacyTrigger | { kind: 'cron'; expression: string } | { kind: 'interval'; everyMinutes: number } |
  { kind: 'watch'; everyMinutes: number; url: string } | { kind: 'event'; source: 'gmail' | 'calendar'; filter?: string }
type Action = { kind: 'mission'; goal: string } | { kind: 'notice'; text: string; email?: string }
export type Observation = { at: number; value: number | string | boolean }
export type Rule = { id: string; title: string; active: boolean; nextAt: number | null; humanSchedule?: string; lastNotice?: string; trigger: Trigger; action: Action; observations?: Observation[];
  display?: RoutineDisplay; lastDisplay?: RoutineDisplayResult
  /** P18: conexiones que la rutina puede leer sin nadie delante, y por qué la pausó Nexo. */
  grants?: RoutineGrant[]; pausedReason?: string
  /** P20: web que abre la rutina con la sesión guardada (solo con el permiso `browser`). */
  browserUrl?: string }
export type RoutineGrant = 'gmail' | 'google_calendar' | 'google_drive' | 'slack' | 'browser' | 'login'
type Run = { id: string; ruleId: string; title: string; at: number; state: 'dispatching' | 'fired' | 'ignored' | 'failed'; missionId?: string; notice?: string;
  delivery?: { to: string; state: 'pending' | 'rejected' | 'sending' | 'dry-run' | 'sent' | 'uncertain' } }
export type Reminder = Run & { preview: string;artifactId?:string }
export type Agenda = { next: Rule[]; recent: Run[]; pendingEmail: Run[]; reminders?: Reminder[]; remindersUpdating?: boolean }
type Mutate = <T>(path: string, data: unknown) => Promise<T>

const triggers = { schedule: 'Horario', webhook: 'Webhook', monitor: 'Monitor' }
const status = { dispatching: 'En curso', fired: 'Disparada', ignored: 'Sin novedad', failed: 'Error de comprobación' }
const delivery = { pending: 'Pendiente', rejected: 'Rechazado', sending: 'En proceso', 'dry-run': 'Simulado', sent: 'Enviado', uncertain: 'Envío no confirmado' }
const at = (ms: number) => new Date(ms).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })

export function LiveRuns({ runs, busy, attention = false, open, resolve }: {
  runs: Run[]; busy: boolean; attention?: boolean; open(id: string): void; resolve(id: string, choice: 'approve' | 'reject'): void;
}) {
  if (attention && !runs.length) return null
  if (!runs.length) return <section className="surface"><p>Todavía no hay actividad.</p></section>
  return <section className="panel timeline" aria-label={attention ? 'Correo por aprobar' : 'Actividad reciente'}>
      {runs.map(run => <article key={run.id}>
        <IconTile><Glyph name={attention ? 'attention' : 'automation'} size={18} /></IconTile>
        <div><strong>{run.title}</strong> <span className="badge">{status[run.state]}</span>
        {attention && run.delivery?.state === 'pending' && <span className="nx-attention-kind">Aprobación</span>}
        {run.notice && <p className="live-text">{run.notice}</p>}
        {run.missionId && <button className="button secondary compact" onClick={() => open(run.missionId!)}>Abrir misión</button>}
        {run.delivery && <p>Correo a <strong>{run.delivery.to}</strong> · {delivery[run.delivery.state]}</p>}
        {run.delivery?.state === 'pending' && <div className="card-top">
          <button className="button primary" disabled={busy} onClick={() => resolve(run.id, 'approve')}>Aprobar correo</button>
          <button className="button secondary" disabled={busy} onClick={() => resolve(run.id, 'reject')}>Rechazar</button>
        </div>}
        </div><time dateTime={new Date(run.at).toISOString()}>{at(run.at)}</time>
      </article>)}
  </section>
}

export function LiveAutomations({ rules, runs, post, perform, busy, prefillGoal = '' }: {
  rules: Rule[]; runs: Run[]; post: Mutate; perform(action: () => Promise<void>): void; busy: boolean; prefillGoal?: string;
}) {
  const [editing, edit] = useState<Rule | undefined>()
  const [formOpen, setFormOpen] = useState(false)
  const [nonce, increment] = useState(0)
  const [trigger, chooseTrigger] = useState<LegacyTrigger['kind']>('schedule')
  const [action, chooseAction] = useState<Action['kind']>('mission')
  const [format, chooseFormat] = useState<'json' | 'html'>('json')
  const [secret, setSecret] = useState<{ id: string; key: string }>()
  function reset(rule?: Rule) {
    edit(rule); increment(n => n + 1)
    const kind = rule?.trigger.kind
    chooseTrigger(kind === 'monitor' || kind === 'webhook' ? kind : 'schedule'); chooseAction(rule?.action.kind ?? 'mission')
    chooseFormat(rule?.trigger.kind === 'monitor' ? rule.trigger.format : 'json')
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const text = (field: string) => String(data.get(field) ?? '').trim()
    const everyMinutes = Number(data.get('interval'))
    const source: LegacyTrigger = trigger === 'monitor' ? { kind: trigger, everyMinutes, url: text('url'), format, path: text('path'), expected: text('expected') }
      : trigger === 'schedule' ? { kind: trigger, everyMinutes } : { kind: trigger }
    const target: Action = action === 'mission' ? { kind: action, goal: text('goal') }
      : { kind: action, text: text('notice'), ...(text('email') ? { email: text('email') } : {}) }
    perform(async () => {
      const result = await post<{ rule: Rule; signingKey?: string }>(editing ? 'automations/' + editing.id + '/edit' : 'automations',
        { title: text('title'), trigger: source, action: target })
      if (result.signingKey) setSecret({ id: result.rule.id, key: result.signingKey })
      reset()
      setFormOpen(false)
    })
  }
  const current = editing?.trigger
  const outcome = editing?.action
  return <div className="stack">
    {secret && <section className="surface stack">
      <h2>Guarda el secreto del webhook</h2><p>Solo se muestra ahora. El endpoint exige autenticación de Google además de la firma.</p>
      <p className="live-text"><code>/hooks/v1/{secret.id}</code></p>
      <p className="live-text"><code>{secret.key}</code></p><button type="button" className="button secondary" onClick={() => setSecret(undefined)}>Ocultar secreto</button>
    </section>}
    <button type="button" className="button primary nx-new-automation" onClick={() => { reset(); setFormOpen(true) }}>Nueva automatización</button>
    {formOpen && <form key={nonce} className="surface form-stack" onSubmit={save}>
      <h2>{editing ? 'Editar automatización' : 'Nueva automatización'}</h2>
      <label>Nombre<input name="title" maxLength={100} defaultValue={editing?.title} required /></label>
      <label>Disparador<select value={trigger} onChange={e => chooseTrigger(e.target.value as LegacyTrigger['kind'])}>
        {Object.entries(triggers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {trigger !== 'webhook' && <label>Intervalo en minutos<input type="number" name="interval" min={1} max={10080} defaultValue={current && 'everyMinutes' in current ? current.everyMinutes : 15} required /></label>}
      {trigger === 'monitor' && <>
        <label>URL HTTPS pública<input type="url" name="url" defaultValue={current?.kind === 'monitor' ? current.url : ''} maxLength={500} required /></label>
        <label>Formato<select value={format} onChange={e => chooseFormat(e.target.value as 'json' | 'html')}><option>json</option><option>html</option></select></label>
        {format === 'json' && <label>Ruta JSON (opcional)<input name="path" placeholder="status.ready" maxLength={120} defaultValue={current?.kind === 'monitor' ? current.path : ''} /></label>}
        <label>{format === 'json' ? 'Valor esperado' : 'Texto que debe contener'}<input name="expected" maxLength={240} defaultValue={current?.kind === 'monitor' ? current.expected : ''} required /></label>
        <small>El monitor dispara al detectar que se cumple la condición, no en cada comprobación.</small>
      </>}
      <label>Al disparar<select value={action} onChange={e => chooseAction(e.target.value as Action['kind'])}><option value="mission">Crear misión</option><option value="notice">Crear aviso</option></select></label>
      {action === 'mission'
        ? <label>Objetivo<textarea name="goal" maxLength={900} defaultValue={outcome?.kind === 'mission' ? outcome.goal : prefillGoal} required /></label>
        : <><label>Aviso<textarea name="notice" maxLength={900} defaultValue={outcome?.kind === 'notice' ? outcome.text : ''} required /></label>
          <label>Correo opcional; requiere aprobación<input type="email" name="email" maxLength={254} defaultValue={outcome?.kind === 'notice' ? outcome.email : ''} /></label></>}
      <div className="card-top"><button className="button primary" disabled={busy}>Guardar</button>
        <button type="button" className="button secondary" onClick={() => { reset(); setFormOpen(false) }}>Cancelar</button></div>
    </form>}
    <section className="nx-automation-grid" aria-label="Tus automatizaciones">
      {!rules.length && <p>Aún no hay automatizaciones.</p>}
      {rules.map(rule => {
        const lastRun = runs.find(run => run.ruleId === rule.id)
        const kind = rule.trigger.kind
        const schedule = kind === 'webhook' ? `/hooks/v1/${rule.id}` : rule.humanSchedule
        return <article className="nx-automation-card" key={rule.id}>
        <header><span className="eyebrow">{kind === 'schedule' || kind === 'cron' || kind === 'interval' ? 'HORARIO' : kind === 'monitor' || kind === 'watch' ? 'MONITOR' : 'EVENTO'}</span>
          <button className="nx-rule-toggle" role="switch" aria-checked={rule.active} aria-label={`Activar ${rule.title}`} disabled={busy}
            onClick={() => perform(async () => { await post('automations/' + rule.id + '/state', { active: !rule.active }) })}>{rule.active ? 'Activa' : 'Pausada'}</button></header>
        <h3>{rule.title}</h3><p>{rule.action.kind === 'mission' ? rule.action.goal : rule.action.text}</p>
        <code>{schedule}</code><small>{lastRun ? `Última ejecución · ${at(lastRun.at)}` : 'Sin ejecuciones todavía'}</small>
        {rule.lastNotice && <p>{rule.lastNotice}</p>}
        <div className="card-top">{(kind === 'schedule' || kind === 'monitor' || kind === 'webhook') &&
          <button className="button secondary compact" onClick={() => { reset(rule); setFormOpen(true) }}>Editar</button>}
          <button className="button secondary compact" disabled={busy} onClick={() => perform(async () => { await post('automations/' + rule.id + '/state', { active: !rule.active }) })}>{rule.active ? 'Pausar' : 'Reactivar'}</button>
          <button className="button secondary compact" disabled={busy} onClick={() => {
            if (!window.confirm(`¿Borrar «${rule.title}»? Se conservará su historial.`)) return
            perform(async () => { await post('automations/' + rule.id + '/delete', {}); if (editing?.id === rule.id) reset(); if (secret?.id === rule.id) setSecret(undefined) })
          }}>Borrar</button></div>
      </article>})}
    </section>
    <section className="nx-trigger-timeline"><h2>Cronología de disparadores</h2>
      {runs.slice(0, 10).map(run => <article key={run.id}><span className="nx-dot is-done" aria-hidden="true" /><div><strong>{run.title}</strong><small>{status[run.state]}</small></div><time>{at(run.at)}</time></article>)}
      {!runs.length && <p>Todavía no hay disparadores.</p>}
    </section>
  </div>
}
