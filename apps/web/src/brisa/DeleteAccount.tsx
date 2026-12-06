import { useState } from 'react'
import { optionalRequest } from '../client'

export function DeleteAccount({ deleting }: { deleting: boolean }) {
  const [confirm, setConfirm] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'deleted' | 'unavailable' | 'error'>()
  async function erase() {
    setBusy(true)
    try {
      const reply = await optionalRequest<{ deleted: true }>('me/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm }),
      })
      setResult(reply?.deleted ? 'deleted' : 'unavailable')
    } catch { setResult('error') }
    finally { setBusy(false) }
  }
  if (result === 'deleted') return <p role="status">Tu cuenta se ha borrado. <a href="/?_gcp_iap_clear_login_cookie">Salir de Nexo</a></p>
  if (deleting || result === 'unavailable') return <p role="status">{deleting ? 'El borrado está en curso.' : 'El borrado no está disponible en esta sesión.'}</p>
  return confirm === undefined ? <button className="button secondary" onClick={() => setConfirm('')}>Borrar mi cuenta</button>
    : <div className="stack">
      <label className="field">Escribe BORRAR para eliminar tu cuenta y sus datos
        <input value={confirm} onChange={event => setConfirm(event.target.value)} disabled={busy} />
      </label>
      <div className="inline"><button className="button secondary" disabled={busy} onClick={() => setConfirm(undefined)}>Cancelar</button>
        <button className="button primary" disabled={busy || confirm !== 'BORRAR'} onClick={() => void erase()}>Confirmar borrado</button></div>
      {result === 'error' && <p role="alert">No he podido completar el borrado.</p>}
    </div>
}
