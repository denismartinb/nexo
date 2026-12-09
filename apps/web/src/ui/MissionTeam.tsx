// P27 · Ver progreso › Equipo: el único sitio de la interfaz que nombra modelos. Una fila por hilo (nombre, modelo,
// estado y coste), las escaladas y reservas como líneas de actividad y el coste por modelo.
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, sessionUserKey } from '../client'
import type { TeamView } from '../../../../packages/contracts/src/router.ts'
import s from './MissionProgress.module.css'

const dollars = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const cost = (cents: number) => cents > 0 && cents < 1 ? 'menos de ' + dollars.format(0.01) : dollars.format(cents / 100)

export function MissionTeam({ missionId, live }: { missionId: string; live: boolean }) {
  const team = useQuery({ queryKey: ['brisa', sessionUserKey(), 'team', missionId],
    queryFn: async ({ signal }) => (await optionalRequest<TeamView>('missions/' + missionId + '/team', { signal })) ?? null,
    refetchInterval: live ? 5000 : false, retry: false })
  if (team.isPending) return <p role="status" className={s.teamStatus}>Leyendo el equipo…</p>
  if (team.isError) return <div role="alert" className={s.teamStatus}><p>No he podido leer el equipo.</p><button className="button secondary" type="button" onClick={() => void team.refetch()}>Reintentar</button></div>
  if (!team.data?.rows.length) return null
  const { rows, byModel, totalCents } = team.data
  return <section className={s.team} aria-labelledby={'equipo-' + missionId}>
    <h3 id={'equipo-' + missionId}>Equipo</h3>
    <ul aria-label="Hilos del encargo">{rows.map(row => <li key={row.id}>
      <div className={s.row}><span>{row.title}</span><span className={s.model}>{row.model}{row.search && ' + búsqueda de Google'}</span><span>{row.state}</span><span>{cost(row.costCents)}</span></div>
      {row.notes.map(note => <small key={note}>{note}</small>)}
    </li>)}</ul>
    {byModel.length > 0 && <table className={s.costs}><caption>Coste por modelo</caption>
      <thead><tr><th scope="col">Modelo</th><th scope="col">Llamadas</th><th scope="col">Coste</th></tr></thead>
      <tbody>{byModel.map(row => <tr key={row.model}><th scope="row">{row.model}</th><td>{row.calls}</td><td>{cost(row.costCents)}</td></tr>)}</tbody>
      <tfoot><tr><th scope="row">Total</th><td /><td>{cost(totalCents)}</td></tr></tfoot></table>}
  </section>
}
