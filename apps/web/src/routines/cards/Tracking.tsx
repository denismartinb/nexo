import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Tracking({ data }: { data: RoutineDisplayData['tracking'] }) {
  return <ol className={s.track}>{data.steps.map((step, i) => <li key={i} aria-current={i === data.current ? 'step' : undefined} data-done={i < data.current}><span aria-hidden>{i < data.current ? '✓' : i + 1}</span>{step}</li>)}</ol>
}
