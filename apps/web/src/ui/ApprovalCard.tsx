import type { Mission } from '../mission-types'
import { risks } from '../mission-utils'
import { approvalDetails } from '../brisa/approval'
import { copy } from '../copy/es'
import { NotificationSettings } from '../brisa/notifications'
import type { MissionActions } from './MissionBlock'
import s from './Thread.module.css'

export function ApprovalCard({ mission, decision, actions }: {
  mission: Mission; decision: Mission['decisions'][number]; actions: MissionActions;
}) {
  const { node, internal, release, routine, canApprove } = approvalDetails(mission, decision)
  return <section className={s.approval} aria-label="Decisión pendiente">
    <strong>{node ? `¿Continuamos con «${node.title}»?` : 'Necesito comprobar esta autorización'}</strong>
    {node && <><p>{node.instruction}</p><p>Para: {mission.goal}</p>
      {!!node.risks.length && <small>Requiere tu revisión: {node.risks.map(risk => risks[risk]).join(', ')}.</small>}</>}
    {internal && <p>Este paso prepara contenido dentro de Nexo. No envía ni publica nada.</p>}
    {routine && <p>Guardaré la rutina descrita arriba si la apruebas.</p>}
    {release && <><p>Activaré la versión comprobada de tu web en su vista privada. No se publicará en Internet.</p>
      <button onClick={() => actions.openResult(mission, 'web')}>Revisar la versión que voy a activar</button></>}
    {!canApprove && <p role="status">No puedo verificar la acción concreta. No se ejecutará hasta que esté preparada para tu revisión.</p>}
    <div><button onClick={() => actions.resolve(decision, 'reject')} disabled={actions.busy}>{copy.reject}</button>
      <button className={s.primary} onClick={() => actions.resolve(decision, 'approve')} disabled={actions.busy || !canApprove}>{copy.approve}</button></div>
    {canApprove && <NotificationSettings contextual />}
  </section>
}
