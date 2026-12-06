import type { Mission } from '../mission-types'
import s from './MissionChats.module.css'

export function missionStatus(mission: Mission) {
  if (mission.state === 'failed' && Object.values(mission.steps).some(step => step.state === 'rejected') && !Object.values(mission.steps).some(step => step.state === 'failed')) return 'No autorizada'
  if (mission.state === 'completed' && mission.decisions.some(decision => decision.choice === 'approve' && decision.stepId.startsWith('confirm-'))) return 'Resultado listo para revisar'
  return { queued: 'Preparando', running: 'En curso', waiting: mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice) ? 'Necesita tu OK' : 'En pausa', paused: 'En pausa', completed: 'Terminada', cancelled: 'Cancelada', failed: 'No completada' }[mission.state]
}

export function MissionChats({ missions, loading, more, loadingMore, open, create, loadMore }: {
  missions: Mission[]; loading: boolean; more: boolean; loadingMore: boolean;
  open: (id: string) => void; create: () => void; loadMore: () => Promise<unknown>;
}) {
  return <section className={s.list} id="chats-list" tabIndex={-1} aria-label="Chats de tus misiones">
    <div className={s.intro}><p>Un chat para cada misión. Sus mensajes y resultados, siempre juntos.</p><button className={s.create} onClick={create}>Nuevo encargo</button></div>
    {loading ? <p role="status">Abriendo tus chats…</p> : !missions.length ? <p>Aún no hay misiones. ¿Qué quieres conseguir?</p> : <ul>
      {missions.slice().reverse().map(mission => <li key={mission.id}><button className={s.mission} onClick={() => open(mission.id)}>
        <span><strong>{mission.goal}</strong><small>{missionStatus(mission)}<span aria-hidden="true"> · </span><time dateTime={new Date(mission.createdAt ?? 0).toISOString()}>{new Date(mission.createdAt ?? 0).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</time></small></span><span aria-hidden="true">↗</span>
      </button></li>)}
    </ul>}
    {more && <button className={s.more} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Cargando…' : 'Ver más misiones'}</button>}
  </section>
}
