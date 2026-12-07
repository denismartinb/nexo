import type { RoutineDisplayData } from '@nexo/contracts'
import { Value } from './shared'
import s from './cards.module.css'

export function Bars({ data }: { data: RoutineDisplayData['bars'] }) {
  return <><Value value={data.value} delta={data.delta} /><div className={s.bars}>{data.bars.map((bar, i) => <div key={i}><meter min={0} max={Math.max(1, ...data.bars.map(row => row.value))} value={bar.value} aria-label={bar.label} /><small>{bar.label}</small></div>)}</div></>
}
