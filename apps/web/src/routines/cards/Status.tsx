import type { RoutineDisplayData } from '@nexo/contracts'
import s from './cards.module.css'

export function Status({ data }: { data: RoutineDisplayData['status'] }) {
  return <><strong>{data.label}</strong><span className={s.chip} data-tone={data.state}>{data.state === 'ok' ? 'Operativo' : data.state === 'problem' ? 'Incidencia' : 'Sin confirmar'}</span>{data.detail && <small>{data.detail}</small>}</>
}
