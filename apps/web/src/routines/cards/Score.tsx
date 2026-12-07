import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Score({ data }: { data: RoutineDisplayData['score'] }) {
  return <div className={s.score}><span>{data.home}</span><strong>{data.homeScore} – {data.awayScore}</strong><span>{data.away}</span></div>
}
