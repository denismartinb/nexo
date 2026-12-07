import type { RoutineDisplayData } from '@nexo/contracts'

export function Route({ data }: { data: RoutineDisplayData['route'] }) {
  return <><strong>{data.minutes} min</strong><p>{data.from} → {data.to}</p>{data.detail && <small>{data.detail}</small>}</>
}
