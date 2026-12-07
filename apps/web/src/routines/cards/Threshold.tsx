import type { RoutineDisplayData } from '@nexo/contracts'
import { Value } from './shared'
import s from './cards.module.css'

export function Threshold({ data }: { data: RoutineDisplayData['threshold'] }) {
  return <><Value value={data.value} delta={data.delta} /><meter className={s.meter} aria-label={data.rule} min={Math.min(0, data.threshold, data.current) - 1} max={Math.max(0, data.threshold, data.current) + 1} value={data.current} optimum={data.threshold} /><small>{data.rule}</small></>
}
