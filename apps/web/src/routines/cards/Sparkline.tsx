import type { RoutineDisplayData } from '@nexo/contracts'
import { Trend, Value } from './shared'

export function Sparkline({ data }: { data: RoutineDisplayData['sparkline'] }) {
  return <><Value value={data.value} delta={data.delta} /><Trend points={data.series} /></>
}
