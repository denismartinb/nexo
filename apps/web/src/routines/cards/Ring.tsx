import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Ring({ data }: { data: RoutineDisplayData['ring'] }) {
  return <div className={s.score}><svg viewBox="0 0 40 40" role="img" aria-label={data.percent + ' %'} className={s.ring}>
    <circle cx="20" cy="20" r="16" /><circle cx="20" cy="20" r="16" pathLength="100" strokeDasharray={data.percent + ' 100'} />
    </svg><div><strong>{data.value}</strong><p>{data.label}</p></div></div>
}
