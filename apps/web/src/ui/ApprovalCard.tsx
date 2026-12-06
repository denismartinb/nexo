import { useState } from 'react'
import type { AttentionItem } from '@nexo/contracts'
import type { MissionActions } from './MissionBlock'
import s from './Thread.module.css'

export function ApprovalCard({ item, actions }: {
  item: AttentionItem; actions: MissionActions;
}) {
  const { action, preview } = item
  const editable = preview?.type === 'text' && preview.editable
  const [edit, setEdit] = useState<string>()
  const [remember, setRemember] = useState(false)
  const safeToApprove = !!(action?.verb.trim() && action.target.trim() && action.summary.trim())
  const canRemember = 'canRemember' in item && item.canRemember === true &&
    item.kind === 'approval' && safeToApprove && item.options.some(option => option.style === 'primary')
  return <section className={s.approval} aria-label="Decisión pendiente">
    <strong>{item.title}</strong>
    {action && <><p>{action.verb} · {action.target}</p><p className={s.actionText}>{action.summary}</p></>}
    {preview?.type === 'text' && (editable
      ? <label className="field">Contenido de la acción<textarea rows={4} value={edit ?? preview.content} onChange={event => setEdit(event.target.value)} disabled={actions.busy} /></label>
      : <p className={s.actionText}>{preview.content}</p>)}
    {preview?.type === 'diff' && <><p className={s.actionText}>Antes: {preview.before}</p><p className={s.actionText}>Después: {preview.after}</p></>}
    {preview?.type === 'link' && /^https?:\/\//i.test(preview.url) && <a href={preview.url} target="_blank" rel="noreferrer">{preview.label}</a>}
    {preview?.type === 'image' && /^(?:https:\/\/|\/(?!\/))/i.test(preview.href) && <img src={preview.href} alt="Vista previa de la acción" />}
    {item.kind === 'approval' && !safeToApprove && <p role="status">No puedo verificar la acción concreta. No se ejecutará hasta que esté preparada para tu revisión.</p>}
    {canRemember && <label className={s.remember}><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={actions.busy} /> Recordar mi aprobación para esta acción</label>}
    <div>{item.options.map(option => {
      const approves = item.kind === 'approval' && option.style === 'primary'
      return <button key={option.id} className={option.style === 'primary' ? s.primary : undefined}
        onClick={() => actions.resolve(item.id, option.id, approves && editable && edit !== preview.content ? edit : undefined, approves && remember ? true : undefined)}
        disabled={actions.busy || approves && !safeToApprove}>{option.label}</button>
    })}</div>
  </section>
}
