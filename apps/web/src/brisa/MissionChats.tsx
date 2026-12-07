import type { Mission } from '../mission-types'
import s from './MissionChats.module.css'

export function missionStatus(mission: Mission) {
  if (mission.state === 'failed' && Object.values(mission.steps).some(step => step.state === 'rejected') && !Object.values(mission.steps).some(step => step.state === 'failed')) return 'No autorizada'
  if (mission.state === 'completed' && mission.decisions.some(decision => decision.choice === 'approve' && decision.stepId.startsWith('confirm-'))) return 'Resultado listo para revisar'
  return { queued: 'Preparando', running: 'En curso', waiting: mission.decisions.some(decision => !decision.choice) ? 'Necesita tu OK' : 'En pausa', paused: 'En pausa', completed: 'Terminada', cancelled: 'Cancelada', failed: 'No completada' }[mission.state]
}

export function MissionChats({ missions, loading, more, loadingMore, open, loadMore, remove }: {
  missions: Mission[]; loading: boolean; more: boolean; loadingMore: boolean;
  open: (id: string) => void; loadMore: () => Promise<unknown>; remove: (id: string) => void;
}) {
  return <section className={s.list} id="chats-list" tabIndex={-1} aria-label="Chats de tus misiones">
    <div className={s.intro}><p>Un chat para cada misión. Sus mensajes y resultados, siempre juntos.</p></div>
    {loading ? <p role="status">Abriendo tus chats…</p> : !missions.length ? <p>Aún no hay misiones. ¿Qué quieres conseguir?</p> : <ul>
      {missions.slice().reverse().map(mission => <li key={mission.id} className={s.row}><button className={s.mission} onClick={() => open(mission.id)}>
        <span><strong>{mission.goal}</strong><small>{missionStatus(mission)}<span aria-hidden="true"> · </span><time dateTime={new Date(mission.createdAt ?? 0).toISOString()}>{new Date(mission.createdAt ?? 0).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</time></small></span><span aria-hidden="true">↗</span>
      </button><button className={s.trash} type="button" aria-label="Borrar chat" title="Borrar chat" onClick={() => remove(mission.id)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16m-10 0V4h4v3M6 7l1 13h10l1-13m-8 3v7m4-7v7" /></svg>
      </button></li>)}
    </ul>}
    {more && <button className={s.more} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Cargando…' : 'Ver más misiones'}</button>}
  </section>
}
