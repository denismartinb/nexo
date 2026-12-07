import { useId, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { Mission } from '../mission-types'
import s from './MissionChats.module.css'

export function missionStatus(mission: Mission) {
  if (mission.state === 'failed' && Object.values(mission.steps).some(step => step.state === 'rejected') && !Object.values(mission.steps).some(step => step.state === 'failed')) return 'No autorizada'
  if (mission.state === 'completed' && mission.decisions.some(decision => decision.choice === 'approve' && decision.stepId.startsWith('confirm-'))) return 'Resultado listo para revisar'
  return { queued: 'Preparando', running: 'En curso', waiting: mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice) ? 'Necesita tu OK' : 'En pausa', paused: 'En pausa', completed: 'Terminada', cancelled: 'Cancelada', failed: 'No completada' }[mission.state]
}

export function MissionChats({ missions, loading, more, loadingMore, open, loadMore, remove }: {
  missions: Mission[]; loading: boolean; more: boolean; loadingMore: boolean;
  open: (id: string) => void; loadMore: () => Promise<unknown>;
  remove: (id: string) => Promise<void>;
}) {
  const list = useRef<HTMLElement>(null), dialog = useRef<HTMLDialogElement>(null)
  const title = useId(), description = useId()
  const [target, setTarget] = useState<Mission>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function confirm() {
    if (!target || busy) return
    setBusy(true); setError('')
    try {
      await remove(target.id)
      dialog.current?.close()
      list.current?.focus()
    } catch { setError('No se pudo borrar el chat. Puedes intentarlo de nuevo.') }
    finally { setBusy(false) }
  }
  return <section ref={list} className={s.list} id="chats-list" tabIndex={-1} aria-label="Chats de tus misiones">
    <div className={s.intro}><p>Un chat para cada misión. Sus mensajes y resultados, siempre juntos.</p></div>
    {loading ? <p role="status">Abriendo tus chats…</p> : !missions.length ? <p>Aún no hay misiones. ¿Qué quieres conseguir?</p> : <ul>
      {missions.slice().reverse().map(mission => <li className={s.row} key={mission.id}><button className={s.mission} onClick={() => open(mission.id)}>
        <span><strong>{mission.goal}</strong><small>{missionStatus(mission)}<span aria-hidden="true"> · </span><time dateTime={new Date(mission.createdAt ?? 0).toISOString()}>{new Date(mission.createdAt ?? 0).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</time></small></span><span aria-hidden="true">↗</span>
      </button><button type="button" className={s.trash} aria-label={'Borrar chat: ' + mission.goal} onClick={() => {
        setTarget(mission); setError(''); dialog.current?.showModal()
      }}><Trash2 aria-hidden="true" size={18} /></button></li>)}
    </ul>}
    {more && <button className={s.more} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Cargando…' : 'Ver más misiones'}</button>}
    <dialog ref={dialog} className={s.confirm} aria-labelledby={title} aria-describedby={description}
      onCancel={event => { if (busy) event.preventDefault() }}>
      <h2 id={title}>Borrar chat</h2>
      <p id={description}>Se borrará permanentemente «{target?.goal}», junto con sus mensajes y entregables. No se puede deshacer.</p>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="button secondary" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Cancelar</button>
        <button type="button" className="button primary" disabled={busy} onClick={() => void confirm()}>Borrar permanentemente</button></footer>
    </dialog>
  </section>
}
