import { useLayoutEffect, useRef } from 'react'
import type { Mission } from '../mission-types'
import { approvalDetails } from '../brisa/approval'
import { copy } from '../copy/es'
import { LegacyApprovalCard } from './LegacyApprovalCard'
import { ApprovalCard } from './ApprovalCard'
import type { MissionActions } from './MissionBlock'
import s from './DaySection.module.css'

export type DayActions = MissionActions & { error: string; resolveEmail: (id: string, choice: 'approve' | 'reject') => void }
export type PendingMail = { id: string; missionId?: string; title: string; notice?: string; delivery?: { to?: string } }

export function DayMissionActions({ mission, actions, email, open }: {
  mission: Mission; actions: DayActions; email?: PendingMail; open: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const decision = mission.decisions.find(item => !item.choice)
  const attention = mission.f1?.attention.find(item => item.state === 'open')
  const details = decision && approvalDetails(mission, decision)
  const review = () => dialog.current?.showModal()
  const close = () => dialog.current?.close()
  const pendingId = email?.id ?? attention?.id ?? decision?.id
  useLayoutEffect(() => { dialog.current?.close() }, [pendingId])
  const view = <button className={s.open} onClick={open}>{copy.openChat}</button>
  if (pendingId) return <div className={s.dayActions}>
    {email ? <button className={s.open} onClick={review}>Revisar y aprobar</button>
            : attention ? <button className={s.open} onClick={review}>{attention.kind === 'approval' ? 'Revisar y aprobar' : 'Responder'}</button>
      : details?.canApprove && !details.release && !details.isConnector
        ? <button className={s.open} disabled={actions.busy} onClick={() => actions.resolve(decision!, 'approve')}>Aprobar</button>
        : <button className={s.open} onClick={review}>{details?.release || details?.canApprove && details.isConnector ? 'Revisar y aprobar' : 'Revisar'}</button>}
    <button className={s.secondaryAction} onClick={review}>Ver</button>
    <dialog ref={dialog} className={s.actionDialog} aria-label="Revisar encargo">
      {email ? <>
        <p><strong>Para:</strong> {email.delivery?.to}</p>
        <p><strong>Asunto:</strong> {email.title}</p>
        <p><strong>Mensaje:</strong> {email.notice}</p>
        <button className="button secondary" disabled={actions.busy} onClick={() => actions.resolveEmail(email.id, 'reject')}>{copy.reject}</button>
        <button className="button" disabled={actions.busy || !email.delivery?.to || !email.notice} onClick={() => actions.resolveEmail(email.id, 'approve')}>{copy.approve}</button>
      </>  : attention ? <ApprovalCard key={attention.id} item={attention} actions={actions} readOnly={mission.readOnly} /> : decision && <LegacyApprovalCard mission={mission} decision={decision} actions={{ ...actions, openResult: (value, kind) => { close(); actions.openResult(value, kind) } }} />}
      {actions.error && <p role="status">{actions.error}</p>}
      <button className="button secondary" onClick={close}>Cerrar</button>
    </dialog>
  </div>
  return view
}
