import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AttentionItem } from '@nexo/contracts'
import { post, request, RequestError, sessionUserKey } from '../client'
import type { CredentialEntry } from '../brisa/CredentialSettings'
import { isFullFrame, reconnectBrowserFrame, useBrowserFrame } from '../brisa/use-browser-frame'
import s from './Thread.module.css'

export function CredentialReceipt({ missionId, id, summary }: { missionId: string; id: string; summary: string }) {
  const frame = useBrowserFrame(missionId)
  const result = frame && isFullFrame(frame) ? frame.credentialResult : undefined
  return <p className={s.receipt} role="status">{result?.id === id ? result.summary : summary}</p>
}

export function CredentialCard({ item, onResult }: { item: Pick<AttentionItem,
  'id' | 'missionId' | 'title' | 'credentialOrigin' | 'credentialRecipientOrigin' | 'credentialField'>;
  onResult?: (result: string, receiptId?: string) => void }) {
  const [selection, setSelection] = useState('new')
  const [save, setSave] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [error, setError] = useState('')
  const otp = item.credentialField === 'otp'
  const destination = item.credentialOrigin && item.credentialRecipientOrigin
    ? { destination: { origin: item.credentialOrigin, recipientOrigin: item.credentialRecipientOrigin } } : {}
  const path = 'missions/' + item.missionId + '/browser/credentials/' + item.id
  const entries = useQuery({ queryKey: ['brisa', sessionUserKey(), path], gcTime: 0, enabled: !otp,
    queryFn: ({ signal }) => request<{ entries: CredentialEntry[] }>(path, { signal }) })

  async function respond<T extends { kind: string }>(payload: T) {
    setBusy(true); setError('')
    try {
      const response = await post<{ summary?: string; recovered?: boolean; credentialResultId?: string } | undefined>(path, payload)
      if (response?.recovered) reconnectBrowserFrame(item.missionId)
      const summary = response?.summary || (payload.kind === 'skip' ? 'Solicitud omitida.' : 'Respuesta recibida.')
      setResult(summary)
      onResult?.(summary, response?.credentialResultId)
    } catch (error) {
      if (error instanceof RequestError && (error.status === 410 || error.status === 409 ||
          error.status === 404 && error.message !== 'Credencial no disponible.')) {
        setBlocked(true)
        setError('La página caducó. Vuelve a abrirla para iniciar sesión.')
      } else if (!(error instanceof RequestError) || error.status === 423 || error.status >= 500) {
        setBlocked(true)
        setError('No se pudo confirmar el envío. Comprueba la página antes de volver a iniciar sesión.')
      } else setError('No he podido completar este paso. Revisa los datos o pulsa «Omitir».')
    }
    finally { setBusy(false) }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || blocked) return
    if (otp) {
      const form = event.currentTarget, value = String(new FormData(form).get('otp') ?? '')
      form.reset()
      void respond({ kind: 'otp', otp: value })
      return
    }
    if (selection !== 'new') { void respond({ kind: 'saved', id: selection, ...destination }); return }
    const form = event.currentTarget, data = new FormData(form), username = String(data.get('username') ?? '')
    form.reset()
    void respond({ kind: 'new', password: String(data.get('password') ?? ''), ...destination, ...(username ? { username } : {}),
      ...(save ? { label: String(data.get('label') ?? '').trim() } : {}) })
  }

  return <section className={s.approval} aria-label="Solicitud segura de credencial">
    <strong>{item.title}</strong>
    {item.credentialRecipientOrigin
      ? <><p>Página: <b>{item.credentialOrigin}</b></p><p>Se enviarán a <b>{item.credentialRecipientOrigin}</b></p></>
      : <p>Destino: <b>{item.credentialOrigin}</b></p>}
    <p>{otp ? 'Nexo enviará este código una sola vez al sitio. No aparecerá en el chat ni se guardará.'
      : 'Al autorizar, Nexo enviará la credencial solo a ese sitio. No aparecerá en el chat.'}</p>
    {error && <p role="alert">{error}</p>}
    {entries.isError && <p>No he podido leer las credenciales guardadas para este sitio.</p>}
    {busy && <p role="status">Procesando la solicitud…</p>}
    {result ? <p role="status">{result}</p> : blocked ? <button type="button" disabled={busy}
      onClick={() => void respond({ kind: 'skip' })}>Omitir</button> : <form className="stack" onSubmit={submit}>
      {!otp && !!entries.data?.entries.length && <label className="field">Credencial<select value={selection} disabled={busy} onChange={event => setSelection(event.target.value)}>
        <option value="new">Introducir una credencial</option>
        {entries.data.entries.map(entry => <option value={entry.id} key={entry.id}>{entry.label}</option>)}
      </select></label>}
      {otp ? <label className="field">Código de verificación<input name="otp" type="password" autoComplete="one-time-code"
        minLength={4} maxLength={32} pattern="[a-zA-Z0-9]{4,32}" disabled={busy} required /></label> : selection === 'new' && <>
        <label className="field">Usuario (si el sitio lo pide)<input name="username" maxLength={512} autoComplete="off" disabled={busy} /></label>
        <label className="field">Contraseña<input name="password" type="password" maxLength={512} autoComplete="new-password" disabled={busy} required /></label>
        <label className={s.remember}><input type="checkbox" checked={save} disabled={busy} onChange={event => setSave(event.target.checked)} /> Guardar en mi llavero</label>
        {save && <label className="field">Etiqueta<input name="label" maxLength={80} disabled={busy} required /></label>}
      </>}
      <div><button className={s.primary} type="submit" disabled={busy}>Autorizar y enviar</button>{' '}
        <button type="button" disabled={busy} onClick={() => void respond({ kind: 'skip' })}>Omitir</button></div>
    </form>}
  </section>
}
