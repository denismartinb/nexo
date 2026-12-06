import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { optionalRequest, sessionUserKey } from '../client'

type Cost = { id: string; title: string; micros: number }
type Report = {
  month: string; micros: number; currency: 'USD'; plan: 'free' | 'paid'; billable: false
  limits: { dailyBudgetMicros: number; concurrentMissions: number; routines: number; storageBytes: number }
  missions: Cost[]; routines: Cost[]
}
const cost = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD', currencyDisplay: 'code', maximumFractionDigits: 6 })
const month = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const usd = (micros: number) => cost.format(micros / 1_000_000)

function Breakdown({ title, items, missionLinks }: { title: string; items: Cost[]; missionLinks?: boolean }) {
  return <section className="stack">
    <h4>{title}</h4>
    {items.length ? <div className="rich-table"><table>
      <thead><tr><th scope="col">Nombre</th><th scope="col">Coste</th></tr></thead>
      <tbody>{items.map(item => <tr key={item.id}><td>{missionLinks
        ? <Link to={'/chat?m=' + encodeURIComponent(item.id)}>{item.title}</Link> : item.title}</td><td>{usd(item.micros)}</td></tr>)}</tbody>
    </table></div> : <p className="muted">Sin consumo registrado este mes.</p>}
  </section>
}

export function Usage() {
  const report = useQuery({ queryKey: ['brisa', sessionUserKey(), 'usage'],
    queryFn: async ({ signal }) => await optionalRequest<Report>('me/usage', { signal }) ?? null, gcTime: 0 })
  const data = report.data
  if (data === null) return null
  return <section className="surface stack" aria-labelledby="usage-title">
    <h3 id="usage-title">Uso</h3>
    {report.isPending && <p role="status">Consultando el consumo…</p>}
    {report.isError && <div className="stack"><p role="alert">No se ha podido consultar el consumo.</p>
      <button className="button" onClick={() => void report.refetch()}>Reintentar</button></div>}
    {data && <>
      <p><strong>{usd(data.micros)}</strong> en {month.format(new Date(data.month + '-01T00:00:00Z'))}</p>
      <p className="muted">Coste estimado de cómputo. El importe no se te cobra.</p>
      <p>Plan {data.plan === 'free' ? 'gratuito' : 'de pago'}: {usd(data.limits.dailyBudgetMicros)} al día,
        {' '}{data.limits.concurrentMissions} encargos simultáneos, {data.limits.routines} rutinas y {data.limits.storageBytes / 1024 ** 2} MiB.</p>
      <Breakdown title="Por encargo" items={data.missions} missionLinks />
      <Breakdown title="Por rutina" items={data.routines} />
    </>}
  </section>
}
