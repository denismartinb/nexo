// P17 · Estado de la rutina (con `routine.state`): último informe, cifras de la última ejecución frente a la línea base
// y el plan que siguen las ejecuciones. Sin estado (bandera apagada o rutina sin ejecutar) no se muestra nada.
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, sessionUserKey } from '../client'
import { rateMeasurement } from '../../../../packages/contracts/src/metrics'

type RoutineState = {
  plan?: { text: string; frozenAt: number }
  series: { at: number; values: Record<string, number> }[]
  baseline?: { values: Record<string, number> }
  units?: Record<string, string>
  lastReport?: { at: number; text: string; outcome: 'completed' | 'failed' | 'budget' }
  runs: { count: number; failuresInRow: number }
}

const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' })
export const routineStateCopy = {
  title: 'Último informe',
  failed: 'No pude terminar',
  measures: 'Cifras de la última ejecución',
  baseline: (value: string) => 'al empezar: ' + value,
  plan: 'Plan que siguen las ejecuciones',
}

export function RoutineStatePanel({ id }: { id: string }) {
  const state = useQuery({ queryKey: ['brisa', sessionUserKey(), 'routine-state', id],
    queryFn: async ({ signal }) => (await optionalRequest<{ state: RoutineState | null }>('routines/' + id + '/state', { signal }))?.state ?? null })
  const data = state.data
  if (!data?.lastReport) return null
  const last = data.series.at(-1)
  const unit = (name: string) => data.units?.[name] ? ' ' + data.units[name] : ''
  return <section className="surface stack" aria-labelledby={'routine-state-' + id}>
    <h2 id={'routine-state-' + id}>{data.lastReport.outcome === 'completed' ? routineStateCopy.title : routineStateCopy.failed}</h2>
    <time dateTime={new Date(data.lastReport.at).toISOString()}>{date.format(data.lastReport.at)}</time>
    <p>{data.lastReport.text}</p>
    {last && <ul aria-label={routineStateCopy.measures}>{Object.entries(last.values).map(([name, value]) => {
      const base = data.baseline?.values[name]
      // P19: valoración de Core Web Vitals (bueno, mejorable, malo) en las métricas de rendimiento conocidas.
      const rating = rateMeasurement(name, value, data.units?.[name])
      return <li key={name}><strong>{name}: {number.format(value)}{unit(name)}</strong>
        {rating ? <span> · {rating}</span> : null}
        {base !== undefined && base !== value ? ' · ' + routineStateCopy.baseline(number.format(base) + unit(name)) : ''}</li>
    })}</ul>}
    {data.plan && <details><summary>{routineStateCopy.plan}</summary>{data.plan.text.split('\n').filter(Boolean).map((line, i) => <p key={i}>{line}</p>)}</details>}
  </section>
}
