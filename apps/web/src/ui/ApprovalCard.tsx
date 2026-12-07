import { useState } from 'react'
import type { AttentionItem } from '@nexo/contracts'
import type { MissionActions } from './MissionBlock'
import { canApproveConnectorAttention, isConnectorAttention } from '../brisa/approval'
import s from './Thread.module.css'

export function ApprovalCard({ item, actions, readOnly }: {
  item: AttentionItem; actions: Pick<MissionActions, 'busy' | 'resolveAttention'>; readOnly?: boolean;
}) {
  const { action, preview } = item
  const connector = isConnectorAttention(item)
  const editable = !connector && preview?.type === 'text' && preview.editable
  const [edit, setEdit] = useState<string>()
  const [remember, setRemember] = useState(false)
  const safeToApprove = connector ? canApproveConnectorAttention(item) : !!(action?.verb.trim() && action.target.trim() && action.summary.trim())
  const canRemember = !connector && editable && item.kind === 'approval' && safeToApprove && item.options.some(option => option.style === 'primary')
  return <section className={s.approval} aria-label="Decisión pendiente">
    <strong>{item.title}</strong>
    {action && <><p>{action.verb} · {action.target}</p><p className={s.actionText}>{action.summary}</p></>}
    {preview?.type === 'text' && (editable
      ? <label className="field">Contenido de la acción<textarea rows={4} value={edit ?? preview.content} onChange={event => setEdit(event.target.value)} disabled={actions.busy} /></label>
      : <p className={s.actionText}>{preview.content}</p>)}
    {!connector && preview?.type === 'diff' && <><p className={s.actionText}>Antes: {preview.before}</p><p className={s.actionText}>Después: {preview.after}</p></>}
    {!connector && preview?.type === 'link' && /^https?:\/\//i.test(preview.url) && <a href={preview.url} target="_blank" rel="noreferrer">{preview.label}</a>}
    {!connector && preview?.type === 'image' && /^(?:https:\/\/|\/(?!\/))/i.test(preview.href) && <img src={preview.href} alt="Vista previa de la acción" />}
    {item.kind === 'approval' && !safeToApprove && <p role="status">No puedo verificar la acción concreta. No se ejecutará hasta que esté preparada para tu revisión.</p>}
    {canRemember && <label className={s.remember}><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={actions.busy} /> Recordar mi aprobación para esta acción</label>}
    <div>{item.options.filter(option => connector ? option.id === 'approve' || option.id === 'reject'
      : option.id !== 'approve_all' || item.kind === 'approval' && action?.verb === 'submit').map(option => {
      const approves = item.kind === 'approval' && (option.id === 'approve' || option.id === 'approve_all' || option.style === 'primary')
      return <button key={option.id} className={option.style === 'primary' ? s.primary : undefined}
        onClick={() => actions.resolveAttention(item.id, option.id, approves && editable && edit !== preview.content ? edit : undefined, approves && canRemember && remember ? true : undefined)}
        disabled={readOnly || actions.busy || item.state !== 'open' || (approves || connector) && !safeToApprove}>{option.label}</button>
    })}</div>
  </section>
}
