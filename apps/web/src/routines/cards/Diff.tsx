import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Diff({ data }: { data: RoutineDisplayData['diff'] }) {
  return <div className={s.diff}><del>{data.before}</del><ins>{data.after}</ins></div>
}
