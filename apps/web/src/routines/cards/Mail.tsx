import type { RoutineDisplayData } from '@nexo/contracts'

export function Mail({ data }: { data: RoutineDisplayData['mail'] }) {
  return <><small>{data.sender}</small><strong>{data.subject}</strong>{data.snippet && <p>{data.snippet}</p>}</>
}
