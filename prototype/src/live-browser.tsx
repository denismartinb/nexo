import { useEffect, useState } from 'react'

type Frame = {
  revision: number; phase: 'agent' | 'manual' | 'approval' | 'finished'; title: string; url: string; jpeg?: string
  fields: { index: number; label: string }[]; forms: { index: number; method: string }[]
  approval?: { id: string; target: string; fields: string[] }; effect?: string
}

export function LiveBrowser({ id, post, active }: { id: string; active: boolean; post: <T>(path: string, data: unknown) => Promise<T> }) {
  const [frame, setFrame] = useState<Frame>()
  const [field, setField] = useState('')
  const [value, setValue] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function update(next: Frame) { setFrame(old => !old || next.revision >= old.revision ? next : old) }
  useEffect(() => {
    const stream = new EventSource('/v1/browser/' + id + '/frames')
    stream.addEventListener('frame', event => {
      const next: Frame = JSON.parse(event.data)
      update(next)
      if (next.phase === 'finished') stream.close()
    })
    return () => stream.close()
  }, [id])
  async function act(kind: string, params = {}) {
    if (!active || !frame) return
    setBusy(true); setError('')
    try {
      update(await post<Frame>('browser/' + id + '/action', { kind, revision: frame.revision, ...params }))
      setValue('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Acción no disponible.') }
    finally { setBusy(false) }
  }
  return <section className="surface stack" aria-label="Navegador de la misión">
    <h2>Navegador de la misión</h2>
    {!frame && <p>{active ? 'Esperando la primera captura…' : 'No hay capturas disponibles.'}</p>}
    {frame && <><p>{frame.title} · {frame.url}</p>
      {frame.jpeg && <img src={'data:image/jpeg;base64,' + frame.jpeg} alt="Última captura del navegador (campos ocultos)" style={{ width: '100%' }} />}
      {frame.effect && <p role="status">Resultado: {frame.effect}</p>}
      {active && frame.phase === 'agent' && <button className="button secondary" disabled={busy} onClick={() => void act('take')}>Tomar el control</button>}
      {active && frame.phase === 'manual' && <>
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
        <h3>Aprobación · envío externo</h3>
        <p>Destino: {frame.approval.target}. Campos: {frame.approval.fields.join(', ')}.</p>
        <small>Puede implicar datos personales, registro, publicación, costes o efectos irreversibles.</small>
        <div className="card-top"><button className="button primary" disabled={busy} onClick={() => void act('decision', { id: frame.approval!.id, choice: 'approve' })}>Aprobar envío</button>
          <button className="button secondary" disabled={busy} onClick={() => void act('decision', { id: frame.approval!.id, choice: 'reject' })}>Rechazar</button></div>
      </article>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}
