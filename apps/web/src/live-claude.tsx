import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'

export type ClaudeStatus = {
  available?: boolean; state: 'disconnected' | 'connecting' | 'connected' | 'expired' | 'quota_exhausted';
  canSubmit?: boolean; url?: string; attempt?: string;
  restricted?: boolean;
}
const states = { disconnected: 'Desconectado', connecting: 'Conectando', connected: 'Conectado', expired: 'Caducado', quota_exhausted: 'Cuota agotada' }

export function LiveClaude({ status, setStatus, post, compact = false }: {
  status: ClaudeStatus; setStatus(status: ClaudeStatus): void; post<T>(path: string, data: unknown): Promise<T>;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState('')
  const [error, setError] = useState('')
  const [opened, setOpened] = useState('')
  const connecting = status.state === 'connecting'
  useEffect(() => {
    if (!connecting) { setOpened(''); setSubmitted('') }
  }, [connecting])
  async function perform(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await work() } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo conectar Claude.') }
    finally { setBusy(false) }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!status.attempt || !status.canSubmit || status.attempt === submitted) return
    const attempt = status.attempt
    const form = event.currentTarget
    const code = String(new FormData(form).get('code') ?? '').trim()
    form.reset()
    setSubmitted(attempt)
    void perform(async () => { await post('claude/code', { attempt, code }) })
  }
  const controls = <>
    {error && <p role="alert">{error}</p>}
    {!status.available && <p>{status.restricted ? 'Claude requiere acceso de propietario.' : 'El worker oficial de Claude no está habilitado en esta instalación.'}</p>}
    {status.available && !status.canSubmit && <p>Vista previa: puedes generar el enlace oficial, pero no se aceptan códigos reales.</p>}
    {status.available && ['disconnected', 'expired'].includes(status.state) && <button className="button primary" disabled={busy}
      onClick={() => void perform(async () => setStatus(await post<ClaudeStatus>('claude/start', {})))}>Iniciar sesión con Claude</button>}
    {connecting && status.url && <a className="button secondary" href={status.url} target="_blank" rel="noreferrer"
      onClick={() => setOpened(status.attempt ?? '')}>Abrir claude.ai</a>}
    {connecting && !status.url && <p role="status">Esperando al CLI de Claude…</p>}
    {connecting && status.canSubmit && opened === status.attempt && submitted !== status.attempt && <form className="form-stack inner" onSubmit={submit}>
      <label>Pega el código<input type="password" name="code" autoComplete="off" spellCheck={false} maxLength={2048} required /></label>
      <button className="button primary" disabled={busy}>Conectar</button>
    </form>}
    {connecting && submitted === status.attempt && <p role="status">Código entregado o pendiente de confirmación. Si no se conecta, inicia un nuevo intento.</p>}
    {status.available && status.state !== 'disconnected' && <button className="button secondary" disabled={busy}
      onClick={() => void perform(async () => setStatus(await post<ClaudeStatus>('claude/disconnect', {})))}>{connecting ? 'Cancelar intento' : 'Desconectar Claude'}</button>}
  </>
  return compact ? <div className="nx-claude-actions">{controls}</div> : <section className="surface stack">
    <div className="card-top"><h2>Cuenta de Claude</h2><span className="badge" role="status">{states[status.state]}</span></div>
    <p>Inicia sesión con tu cuenta de Claude mediante el CLI oficial. Gemini 2.5 Flash es el modelo predeterminado mientras no haya una cuenta conectada.</p>
    {controls}
  </section>
}
