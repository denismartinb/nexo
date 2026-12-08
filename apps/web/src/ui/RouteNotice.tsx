// P15 · Lo que el enrutador hizo con lo que escribiste en Inicio. Sin temporizadores: el chip se queda hasta tu siguiente
// acción y la hoja espera a que elijas. Ambos van pegados al compositor (por encima del teclado) y se anuncian.
import { useEffect, useRef } from 'react'
import { ROUTER_COPY } from '@nexo/contracts/router'
import s from './RouteNotice.module.css'

export type RouteTarget = { id: string; kind: 'mission' | 'routine'; title: string; pendingQuestion?: string }
export type Routed =
  | { kind: 'continue'; missionId: string; messageId: string; title: string }
  | { kind: 'answer'; missionId: string; messageId: string; title: string }
  | { kind: 'routine'; ruleId: string; title: string; text: string }
  | { kind: 'ask'; text: string; options: RouteTarget[] }
  | { kind: 'moved'; missionId: string; from: string; retracted: boolean }

export const routeCopy = {
  ...ROUTER_COPY,
  answer: (title: string) => `Respondo en «${title}»`,
  moved: 'Lo he abierto como misión nueva.',
  movedLate: (title: string) => `«${title}» ya lo había leído, así que también puede responderlo allí.`,
  close: 'Cerrar aviso',
}

type Props = {
  routed: Routed; busy: boolean
  elsewhere: () => void; choose: (target: RouteTarget | 'new') => void; dismiss: () => void
}

export function RouteNotice({ routed, busy, elsewhere, choose, dismiss }: Props) {
  const sheet = useRef<HTMLElement>(null)
  // La hoja no roba el foco del compositor al teclado, pero sí se anuncia (role=group + aria-live en el contenedor).
  useEffect(() => { if (routed.kind === 'ask' && !matchMedia('(pointer:coarse)').matches) sheet.current?.querySelector('button')?.focus() }, [routed])
  if (routed.kind === 'ask') return <section ref={sheet} className={s.sheet} role="group" aria-labelledby="route-ask" data-route="ask">
    <h2 id="route-ask">{routeCopy.ask}</h2>
    <div>
      {routed.options.map(option => <button key={option.id} disabled={busy} onClick={() => choose(option)}>
        {option.kind === 'routine' ? routeCopy.routineEdit(option.title) : option.title}</button>)}
      <button className={s.new} disabled={busy} onClick={() => choose('new')}>{routeCopy.askNew}</button>
    </div>
  </section>
  const text = routed.kind === 'continue' ? routeCopy.continue(routed.title) : routed.kind === 'answer' ? routeCopy.answer(routed.title)
    : routed.kind === 'routine' ? routeCopy.routineEdit(routed.title) : routed.retracted ? routeCopy.moved : routeCopy.moved + ' ' + routeCopy.movedLate(routed.from)
  return <div className={s.chip} data-route={routed.kind}>
    <span>{text}</span>
    {(routed.kind === 'continue' || routed.kind === 'routine') && <button disabled={busy} onClick={elsewhere}>{routeCopy.undo}</button>}
    <button className={s.close} aria-label={routeCopy.close} onClick={dismiss}>×</button>
  </div>
}
