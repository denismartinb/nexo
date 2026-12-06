import { useState } from 'react'
import { post } from '../client'

export function AccountData({ retryOnly = false, dataOnly = false, deleted }: { retryOnly?: boolean; dataOnly?: boolean; deleted: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const [phrase, setPhrase] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function erase() {
    if (busy || phrase !== 'BORRAR') return
    setBusy(true); setError('')
    try { await post('me/delete', { confirm: phrase }); deleted() }
    catch (reason) { setError(reason instanceof Error ? reason.message : dataOnly ? 'No se pudieron borrar tus datos.' : 'No se pudo borrar tu cuenta.') }
    finally { setBusy(false) }
  }
  return <section className="surface stack"><h3>Tus datos</h3>
    {retryOnly ? <p>Tu cuenta está bloqueada hasta que termine el borrado.</p> :
      <div className="inline">{!dataOnly && <a className="button" href="/v1/me/export" download>Exportar mis datos</a>}
        <button className="button" onClick={() => { setConfirm(!confirm); setError('') }}>{dataOnly ? 'Borrar mis datos de Nexo' : 'Borrar mi cuenta'}</button></div>}
    {(confirm || retryOnly) && <form className="stack" onSubmit={event => { event.preventDefault(); void erase() }}>
      <p>Se eliminarán tus encargos, rutinas y archivos. No puedes deshacer esta acción.</p>
      {dataOnly && <p>Esto no borra tu cuenta de Google.</p>}
      <label className="field">Escribe BORRAR para confirmar<input value={phrase} onChange={event => setPhrase(event.target.value)} autoComplete="off" /></label>
      <button className="button primary" disabled={busy || phrase !== 'BORRAR'}>{busy ? 'Borrando…' : 'Eliminar definitivamente'}</button>
      {error && <p role="alert">{error}</p>}
    </form>}
  </section>
}
