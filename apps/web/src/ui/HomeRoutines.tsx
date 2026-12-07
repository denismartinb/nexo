import { useRef, useState } from 'react'
import { MoreHorizontal, Plus, Repeat2 } from 'lucide-react'
import type { Rule } from '../live-automations'
import { BottomSheet } from './BottomSheet'
import { copy } from '../copy/es'
import s from './HomeDashboard.module.css'

export function HomeRoutines({ rules, open, history, edit, toggle, busy, create }: {
  rules: Rule[]; open: (id: string) => void; history: (id: string) => void; edit?: (id: string) => void;
  toggle: (id: string, active: boolean) => void; busy: boolean; create?: () => void;
}) {
  const [target, setTarget] = useState<Rule>(), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const cancel = () => { clearTimeout(timer.current) }
  return <section className={s.section} aria-labelledby="routines-title">
    <header><div><h2 id="routines-title">{copy.v21.routines}</h2><p>{copy.v21.routinesNote}</p></div>{create && <button className={s.smallAction} onClick={create} aria-label={copy.v21.newRoutine}><Plus size={13} />Nueva</button>}</header>
    <div className={s.routines}>{rules.map(rule => <article key={rule.id} className={s.routine} onContextMenu={event => { event.preventDefault(); setTarget(rule) }}
      onPointerDown={event => { if (event.pointerType === 'touch') timer.current = setTimeout(() => setTarget(rule), 600) }} onPointerMove={cancel} onPointerUp={cancel} onPointerCancel={cancel}>
      <div className={s.routineIcon}><Repeat2 size={16} /></div><div className={s.routineBody}>
        <button className={s.titleButton} onClick={() => open(rule.id)}>{rule.title}</button>
        <p>{rule.active ? rule.humanSchedule ?? (rule.nextAt ? new Date(rule.nextAt).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Activa') : 'En pausa'}</p>
      </div><button className={s.switch} role="switch" aria-checked={rule.active} aria-label={rule.title} disabled={busy} onClick={() => toggle(rule.id, !rule.active)}><span /></button>
      <button className={s.contextButton} onClick={() => setTarget(rule)} aria-label={'Opciones de ' + rule.title}><MoreHorizontal size={16} /></button>
    </article>)}
    {!rules.length && <div className={s.empty}><Repeat2 size={22} /><strong>Lo de cada día, resuelto</strong><p>Crea una rutina y Nexo se ocupará de repetirla.</p>{create && <button className={s.smallAction} onClick={create}>Crear rutina</button>}</div>}</div>
    <BottomSheet open={!!target} close={() => setTarget(undefined)} title={target?.title ?? 'Rutina'}>{target && <>
      {edit && <button className="nx-sheet-action" onClick={() => { edit(target.id); setTarget(undefined) }}>Editar rutina</button>}
      <button className="nx-sheet-action" onClick={() => { history(target.id); setTarget(undefined) }}>Ver historial</button>
      <button className="nx-sheet-action" disabled={busy} onClick={() => { toggle(target.id, !target.active); setTarget(undefined) }}>{target.active ? 'Pausar rutina' : 'Activar rutina'}</button>
    </>}</BottomSheet>
  </section>
}
