import type { RoutineDisplayData } from '@nexo/contracts'

export function List({ data }: { data: RoutineDisplayData['list'] }) {
  return <><strong>{data.headline}</strong><ol>{data.items.map((item, i) => <li key={i}>{item}</li>)}</ol></>
}
