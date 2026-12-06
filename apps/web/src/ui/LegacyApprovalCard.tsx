import type { Mission } from '../mission-types'
import { risks } from '../mission-utils'
import { approvalDetails } from '../brisa/approval'
import { copy } from '../copy/es'
import { RichResponse } from '../rich-response'
import { resultHtml, resultText, type MissionActions } from './MissionBlock'
import s from './Thread.module.css'

export function LegacyApprovalCard({ mission, decision, actions }: {
  mission: Mission; decision: Mission['decisions'][number]; actions: MissionActions;
}) {
  const { node, internal, release, routine, canApprove } = approvalDetails(mission, decision)
  return <section className={s.approval} aria-label="Decisión pendiente">
    <strong>{node ? `¿Continuamos con «${node.title}»?` : 'Necesito comprobar esta autorización'}</strong>
    {node && <><p>{node.instruction}</p>{node.tool !== 'authorize' && <p>Para: {mission.goal}</p>}
      {!!node.risks.length && !internal && <small>Requiere tu revisión: {node.risks.map(risk => risks[risk]).join(', ')}.</small>}</>}
    {node?.tool === 'authorize' && (mission.designVersion
      ? <button onClick={() => actions.openResult(mission, 'design')}>Revisar diseño</button>
      : resultHtml(mission) || mission.projectBuild
        ? <button onClick={() => actions.openResult(mission, 'web')}>Revisar vista previa</button>
        : resultText(mission) && <details><summary>Revisar borrador</summary><RichResponse text={resultText(mission)} /></details>)}
    {internal && node?.tool !== 'authorize' && <p>Solo prepararé el contenido. No envía ni publica nada.</p>}
    {routine && <p>Guardaré la rutina descrita arriba si la apruebas.</p>}
    {release && <><p>Activaré la versión comprobada de tu web en su vista privada. No se publicará en Internet.</p>
      <button onClick={() => actions.openResult(mission, 'web')}>Revisar la versión que voy a activar</button></>}
    {!canApprove && <p role="status">No puedo verificar la acción concreta. No se ejecutará hasta que esté preparada para tu revisión.</p>}
    <div><button onClick={() => actions.resolve(decision, 'reject')} disabled={actions.busy}>{copy.reject}</button>
      <button className={s.primary} onClick={() => actions.resolve(decision, 'approve')} disabled={actions.busy || !canApprove}>{copy.approve}</button></div>
  </section>
}
