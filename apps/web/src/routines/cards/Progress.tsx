import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Progress({ data }: { data: RoutineDisplayData['progress'] }) {
  return <><strong>{data.title}</strong><div className={s.progress}><progress max={100} value={data.percent} aria-label={data.title} /><span>{data.percent} %</span></div>{data.detail && <small>{data.detail}</small>}</>
}
