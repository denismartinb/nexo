import { useId, useRef, useState } from 'react'
import { ArrowUpRight, Plus, Search, Trash2 } from 'lucide-react'
import type { Mission } from '../mission-types'
import { copy } from '../copy/es'
import { plainExcerpt } from '../rich-content'
import { BottomSheet } from '../ui/BottomSheet'
import { filterMissions, missionDateGroup, needsYou, type MissionFilter } from './mission-list'
import s from './MissionChats.module.css'

export function missionStatus(mission: Mission) {
  if (mission.state === 'failed' && Object.values(mission.steps).some(step => step.state === 'rejected') && !Object.values(mission.steps).some(step => step.state === 'failed')) return 'No autorizada'
  if (needsYou(mission)) return 'Espera tu OK'
  return { queued: 'Preparando', running: 'En curso', waiting: 'En pausa', paused: 'En pausa', completed: 'Hecha', cancelled: 'Cancelada', failed: 'No completada' }[mission.state]
}
export function MissionChats({ missions, loading, more, loadingMore, open, loadMore, remove, start }: {
  missions: Mission[]; loading: boolean; more: boolean; loadingMore: boolean; open: (id: string) => void;
  loadMore: () => Promise<unknown>; remove: (id: string) => Promise<void>; start?: () => void;
}) {
  const list = useRef<HTMLElement>(null), searchId = useId()
  const [target, setTarget] = useState<Mission>(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [filter, setFilter] = useState<MissionFilter>('Todas'), [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const visible = filterMissions(missions, filter, search)
  async function confirm() {
    if (!target || busy) return
    setBusy(true); setError('')
    try { await remove(target.id); setTarget(undefined) }
    catch { setError('No se pudo borrar la misión. Puedes intentarlo de nuevo.') }
    finally { setBusy(false) }
  }
  return <section ref={list} className={s.list} id="chats-list" tabIndex={-1} aria-label="Misiones" data-screen="missions">
    <header className={s.intro}><div><h1>{copy.v21.missions}</h1><p>Todo lo que haces con Nexo, en un sitio</p></div>
      <button className="glass nx-icon-button" aria-label="Buscar misiones" aria-expanded={searching} aria-controls={searchId} onClick={() => setSearching(value => !value)}><Search size={18} /></button>
      {start && <button className="glass nx-icon-button" aria-label="Nueva misión" onClick={start}><Plus size={20} /></button>}
    </header>
    {searching && <label className={s.search} id={searchId}><Search size={16} /><input type="search" aria-label="Buscar misiones" placeholder="Buscar misiones…" autoFocus value={search} onChange={event => setSearch(event.target.value)} /></label>}
    <div className={s.filters} role="group" aria-label="Filtrar misiones">{(['Todas', 'Esperan tu OK', 'En curso', 'Hechas'] as MissionFilter[]).map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}</div>
    {loading ? <div className={s.skeleton} role="status" aria-label="Abriendo misiones"><div className="sk" /><div className="sk" /><div className="sk" /></div> : !visible.length ? <div className={s.empty}>
      <span aria-hidden="true">✦</span><h2>{missions.length ? 'No hay misiones con ese filtro' : copy.v21.emptyMissions}</h2>
      <p>{missions.length ? 'Prueba otra búsqueda o vuelve a verlas todas.' : 'Una pregunta, un viaje, una idea. Tú pides, Nexo lo resuelve.'}</p>
      {missions.length ? <button className={s.more} onClick={() => { setFilter('Todas'); setSearch('') }}>Ver todas</button> : start && <button className={s.more} onClick={start}>{copy.v21.askSomething}</button>}
    </div> : (['Hoy', 'Esta semana', 'Anteriores'] as const).map(group => {
      const items = visible.filter(mission => missionDateGroup(mission.createdAt ?? 0) === group)
      return !!items.length && <section className={s.group} key={group} aria-label={group}><h2>{group}</h2><ul>{items.map(mission => {
        const working = ['running', 'queued'].includes(mission.state), waiting = needsYou(mission)
        return <li className={s.row} key={mission.id} data-waiting={waiting}>
          <button className={s.mission} onClick={() => open(mission.id)}><span className={s.missionIcon} aria-hidden="true">{working ? '◌' : waiting ? '◷' : '✓'}</span>
            <span><strong>{plainExcerpt(mission.ficha?.title ?? mission.goal, 88)}</strong><small>{plainExcerpt(mission.f1?.statusPhrase ?? missionStatus(mission), 60)}<span aria-hidden="true"> · </span><time dateTime={new Date(mission.createdAt ?? 0).toISOString()}>{new Date(mission.createdAt ?? 0).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</time></small>
            <em>{missionStatus(mission)}</em></span><ArrowUpRight size={14} aria-hidden="true" /></button>
          <button type="button" className={s.trash} aria-label={'Borrar misión: ' + plainExcerpt(mission.ficha?.title ?? mission.goal, 88)} onClick={() => { setTarget(mission); setError('') }}><Trash2 aria-hidden="true" size={15} /></button>
        </li>
      })}</ul></section>
    })}
    {more && <button className={s.more} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Cargando…' : 'Ver más misiones'}</button>}
    <BottomSheet open={!!target} close={() => { if (!busy) setTarget(undefined) }} title={copy.v21.deleteQuestion} fallbackFocus={list}>
      <p>«{target?.goal}»</p><p>{target && ['running', 'queued', 'waiting', 'paused'].includes(target.state) ? copy.v21.deleteRunning : 'También se borrarán sus mensajes y resultados.'} Tendrás unos segundos para deshacerlo.</p>
      {error && <p role="alert">{error}</p>}
      <button className="nx-sheet-action" disabled={busy} onClick={() => void confirm()}>{copy.v21.delete}</button>
      <button className="nx-sheet-action" disabled={busy} onClick={() => setTarget(undefined)}>{copy.v21.cancel}</button>
    </BottomSheet>
  </section>
}
