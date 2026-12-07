import { useState } from 'react'
import { useBrowserFrame, type BrowserFrame } from './brisa/use-browser-frame'

export function LiveBrowser({ id, post, active }: { id: string; active: boolean; post: <T>(path: string, data: unknown) => Promise<T> }) {
  const streamed = useBrowserFrame(id)
  const [acted, setActed] = useState<{ id: string; frame: BrowserFrame }>()
  const frame = acted?.id === id && acted.frame.revision > (streamed?.revision ?? -1) ? acted.frame : streamed
  const [field, setField] = useState('')
  const [value, setValue] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function act(kind: string, params = {}) {
    if (!active || !frame) return
    setBusy(true); setError('')
    try {
      setActed({ id, frame: await post<BrowserFrame>('browser/' + id + '/action', { kind, revision: frame.revision, ...params }) })
      setValue('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Acción no disponible.') }
    finally { setBusy(false) }
  }
  if (!frame && !active) return null
  return <section className="surface stack" aria-label="Navegador de la misión">
    <h2>Navegador de la misión</h2>
    {!frame && <p>Esperando la primera captura…</p>}
    {frame && <><p>{frame.title} · {frame.url}</p>
      {frame.jpeg && <img src={'data:image/jpeg;base64,' + frame.jpeg} alt="Última captura del navegador (campos ocultos)" style={{ width: '100%' }} />}
      {frame.effect && <p role="status">Resultado: {frame.effect}</p>}
      {active && !frame.loginOnly && frame.phase === 'agent' && <button className="button secondary" disabled={busy} onClick={() => void act('take')}>Tomar el control</button>}
      {active && !frame.loginOnly && frame.phase === 'manual' && <>
        <form className="form-stack" onSubmit={event => { event.preventDefault(); void act('navigate', { url: target }) }}>
          <label>Dirección HTTPS<input type="url" required value={target} onChange={event => setTarget(event.target.value)} /></label>
          <button className="button secondary" disabled={busy}>Abrir dirección</button>
        </form>
        {frame.fields.length > 0 && <form className="form-stack" onSubmit={event => { event.preventDefault(); void act('fill', { index: Number(field), value }) }}>
          <label>Campo<select value={field} onChange={event => setField(event.target.value)} required>
            <option value="">Seleccionar</option>{frame.fields.map(item => <option value={item.index} key={item.index}>{item.label || 'Campo ' + item.index}</option>)}
          </select></label>
          <label>Valor<input maxLength={300} value={value} onChange={event => setValue(event.target.value)} /></label>
          <button className="button secondary" disabled={busy}>Rellenar sin enviar</button>
        </form>}
        {frame.forms.filter(form => form.method === 'post').map(form => <button type="button" key={form.index} className="button secondary"
          disabled={busy} onClick={() => void act('prepare', { index: form.index })}>Preparar formulario {form.index + 1} para aprobación</button>)}
        <button className="button secondary" disabled={busy} onClick={() => void act('resume')}>Devolver el control</button>
      </>}
      {active && frame.approval && <article className="panel stack">
        <h3>{frame.loginOnly ? 'Abrir el acceso al sitio' : 'Aprobación · envío externo'}</h3>
        <p>Destino: {frame.approval.target}.{!frame.loginOnly && ' Campos: ' + frame.approval.fields.join(', ') + '.'}</p>
        <small>{frame.loginOnly ? 'Nexo no enviará credenciales.' : 'Puede implicar datos personales, registro, publicación, costes o efectos irreversibles.'}</small>
        <div className="card-top"><button className="button primary" disabled={busy} onClick={() => void act('decision', { id: frame.approval!.id, choice: 'approve' })}>{frame.loginOnly ? 'Abrir acceso' : 'Aprobar envío'}</button>
          <button className="button secondary" disabled={busy} onClick={() => void act('decision', { id: frame.approval!.id, choice: 'reject' })}>Rechazar</button></div>
      </article>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}
