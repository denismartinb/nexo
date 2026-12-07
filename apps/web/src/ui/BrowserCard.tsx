import { useState } from 'react'
import { isFullFrame, publishBrowserFrame, useBrowserFrame, type BrowserFrame, type FullFrame } from '../brisa/use-browser-frame'
import { post } from '../client'
import { copy } from '../copy/es'
import { CredentialCard, CredentialReceipt } from './CredentialCard'
import s from './Thread.module.css'

const phaseCopy: Record<BrowserFrame['phase'], string> = copy.browserPhase

export function BrowserApproval({ id, frame }: { id: string; frame: FullFrame }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { approval, sessionApproval } = frame
  async function decide(data: object) {
    setBusy(true); setError('')
    try {
      publishBrowserFrame(id, await post<FullFrame>('missions/' + id + '/browser/control', { ...data, revision: frame.revision }))
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Acción no disponible.') }
    finally { setBusy(false) }
  }
  if (!approval && !sessionApproval) return null
  return <article className="panel stack">
    {approval && <>
      <h3>Aprobación · acción externa</h3>
      <p>{approval.label} · {approval.target}</p>
      {approval.fields.length > 0 && <dl>{approval.fields.map((field, index) =>
        <div key={index}><dt>{field.name}</dt><dd>{field.value}</dd></div>)}</dl>}
      <div className="card-top">
        {(['approve', 'reject', ...(approval.canApproveAll ? ['approve_all'] : [])]).map(choice =>
          <button type="button" key={choice} className={'button ' + (choice === 'approve' ? 'primary' : 'secondary')}
            disabled={busy} onClick={() => void decide({ kind: 'decision', id: approval.id, choice })}>
            {choice === 'approve' ? 'Aprobar' : choice === 'reject' ? 'Rechazar' : 'Aprobar todo'}
          </button>)}
      </div>
      <small>«Aprobar todo» solo cubre enlaces del mismo origen en esta sesión. Un inicio de sesión en otro origen requiere otra aprobación.</small>
      {approval.canApproveAll && <small>También aprueba esta acción, pero no cubre otros envíos ni credenciales.</small>}
    </>}
    {sessionApproval && <div><small>Autorización activa para enlaces de {sessionApproval}. </small>
      <button type="button" disabled={busy} onClick={() => void decide({ kind: 'revoke_approval' })}>Revocar autorización</button></div>}
    {error && <p role="alert">{error}</p>}
  </article>
}

export function BrowserCard({ id, url, open, active, legacy }: { id: string; url: string; open: () => void; active: boolean; legacy: boolean }) {
  const frame = useBrowserFrame(id)
  const full = frame && isFullFrame(frame) ? frame : undefined
  const [error, setError] = useState('')
  const [credentialResult, setCredentialResult] = useState<{ id: string; summary: string; receiptId?: string }>()
  const current = frame ? frame.effect || phaseCopy[frame.phase] : copy.browserLoading
  async function takeControl() {
    open()
    if (!active || !full || full.manualControl || full.phase === 'manual' || full.phase === 'finished') return
    setError('')
    try { publishBrowserFrame(id, await post<FullFrame>('missions/' + id + '/browser/takeover', { revision: full.revision })) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo tomar el control.') }
  }
  return <section className={s.browser} aria-label={copy.browser}>
    <div className={s.url}><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 1 1 8 0v4" /></svg><b>{frame?.url ?? url}</b></div>
    {frame?.jpeg && <button type="button" className="button secondary" style={{ padding: 0, width: '100%' }}
      aria-label="Abrir captura y tomar el control" onClick={() => void takeControl()}>
      <img src={'data:image/jpeg;base64,' + frame.jpeg} alt={frame.title ? copy.browserCapture + ': ' + frame.title : copy.browserCapture} />
    </button>}
    <div className={s.browserStatus}><strong>{copy.browserActivity}</strong><span>{copy.browserNow}</span> {current}</div>
    <button className="button secondary" onClick={() => full?.phase === 'agent' ? void takeControl() : open()}>{frame?.phase === 'agent' && full ? copy.browserTake : copy.browserOpen}</button>
    {active && full && <BrowserApproval id={id} frame={full} />}
    {active && legacy && full?.credential && <CredentialCard key={full.credential.id}
      onResult={(summary, receiptId) => setCredentialResult({ id: full.credential!.id, summary, receiptId })}
      item={{ id: full.credential.id, missionId: id, title: 'Necesito que autorices el inicio de sesión',
        credentialOrigin: full.credential.origin, credentialRecipientOrigin: full.credential.recipientOrigin,
        credentialField: full.credential.fieldRef ? 'otp' : undefined }} />}
    {credentialResult && (!active || full?.credential?.id !== credentialResult.id) &&
      <CredentialReceipt missionId={id} id={credentialResult.receiptId ?? credentialResult.id} summary={credentialResult.summary} />}
    {error && <p role="alert">{error}</p>}
  </section>
}
