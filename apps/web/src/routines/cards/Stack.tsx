import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Stack({ data }: { data: RoutineDisplayData['stack'] }) {
  return <><strong>{data.value}</strong><div className={s.segments} aria-hidden>{data.segments.map((row, i) => <span key={i} style={{ flexGrow: row.value }} />)}</div>
    <ul className={s.legend}>{data.segments.map((row, i) => <li key={i}>{row.label}: {row.value.toLocaleString('es-ES')}</li>)}</ul></>
}
