import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { del, optionalRequest, post, request, sessionUserKey } from '../client'

export type CredentialEntry = { id: string; origin: string; label: string }

export function CredentialSettings() {
  const [editing, setEditing] = useState<CredentialEntry | 'new'>()
  const [confirming, setConfirming] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const vault = useQuery({ queryKey: ['brisa', sessionUserKey(), 'credentials'], gcTime: 0,
    queryFn: async ({ signal }) => (await optionalRequest<CredentialEntry[]>('me/credentials', { signal })) ?? null })
  if (vault.data === null) return null

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !editing) return
    const form = event.currentTarget, data = new FormData(form)
    const label = String(data.get('label') ?? '').trim(), username = String(data.get('username') ?? ''), password = String(data.get('password') ?? '')
    const update = { label, ...(username ? { username } : {}), ...(password ? { password } : {}) }
    form.reset()
    setBusy(true); setError('')
    try {
      if (editing === 'new') await post('me/credentials', { ...update, origin: String(data.get('origin') ?? '').trim() })
      else await request('me/credentials/' + editing.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(update) })
      await vault.refetch()
      setEditing(undefined)
    } catch { setError('No he podido guardar la credencial. Revisa los datos y vuelve a intentarlo.') }
    finally { setBusy(false) }
  }

  async function remove(id: string) {
    setBusy(true); setError('')
    try { await del('me/credentials/' + id); await vault.refetch(); setConfirming(undefined) }
    catch { setError('No he podido borrar la credencial. Vuelve a intentarlo.') }
    finally { setBusy(false) }
  }

  return <section className="surface stack">
    <h3>Llavero de credenciales</h3>
    <p>Guarda credenciales para iniciar sesión en sitios concretos sin compartirlas en el chat.</p>
    {vault.isPending && <p role="status">Abriendo el llavero…</p>}
    {vault.isError && <div role="alert"><p>No he podido abrir el llavero.</p><button className="button" onClick={() => void vault.refetch()}>Reintentar</button></div>}
    {error && <p role="alert">{error}</p>}
    {vault.data?.length === 0 && <p className="muted">Todavía no has guardado ninguna credencial.</p>}
    {vault.data?.map(entry => <div key={entry.id} className="stack">
      <div><strong>{entry.label}</strong><p className="muted">{entry.origin} · <span aria-label="Contraseña oculta">••••••••</span></p></div>
      {confirming === entry.id ? <div className="stack"><p>¿Borrar «{entry.label}» del llavero?</p><div>
        <button className="button" disabled={busy} onClick={() => void remove(entry.id)}>Sí, borrar</button>{' '}
        <button className="button" disabled={busy} onClick={() => setConfirming(undefined)}>Cancelar</button></div></div> : <div>
        <button className="button" aria-label={'Editar ' + entry.label} disabled={busy} onClick={() => { setEditing(entry); setConfirming(undefined); setError('') }}>Editar</button>{' '}
        <button className="button" aria-label={'Borrar ' + entry.label} disabled={busy} onClick={() => { setEditing(undefined); setConfirming(entry.id); setError('') }}>Borrar</button></div>}
    </div>)}
    {vault.data && !editing && <button className="button" disabled={busy} onClick={() => { setEditing('new'); setConfirming(undefined); setError('') }}>Añadir credencial</button>}
    {editing && <form key={editing === 'new' ? editing : editing.id} className="stack" onSubmit={save}>
      {editing === 'new' ? <label className="field">Sitio HTTPS<input name="origin" type="url" placeholder="https://ejemplo.com" maxLength={300} required /></label>
        : <p className="muted">Sitio: {editing.origin}. Para cambiar de sitio, crea otra credencial.</p>}
      <label className="field">Etiqueta<input name="label" maxLength={80} defaultValue={editing === 'new' ? '' : editing.label} required /></label>
      <label className="field">Usuario (opcional)<input name="username" maxLength={512} autoComplete="off" /></label>
      <label className="field">Contraseña<input name="password" type="password" maxLength={512} autoComplete="new-password" required={editing === 'new'} /></label>
      {editing !== 'new' && <p className="muted">Deja el usuario o la contraseña en blanco para conservarlos.</p>}
      <div><button className="button" disabled={busy} type="submit">Guardar</button>{' '}
        <button className="button" disabled={busy} type="button" onClick={() => { setEditing(undefined); setError('') }}>Cancelar</button></div>
    </form>}
  </section>
}
