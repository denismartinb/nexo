import type { RoutineDisplayData } from '@nexo/contracts'

export function Bullets({ data }: { data: RoutineDisplayData['bullets'] }) {
  return <><strong>{data.headline}</strong><ul>{data.items.map((item, i) => <li key={i}>{item}</li>)}</ul></>
}
