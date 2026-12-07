import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Availability({ data }: { data: RoutineDisplayData['availability'] }) {
  return <><strong>{data.label}</strong><span className={s.chip} data-tone={data.available ? 'ok' : 'problem'}>{data.available ? 'Disponible' : 'Agotado'}</span>{data.detail && <small>{data.detail}</small>}</>
}
