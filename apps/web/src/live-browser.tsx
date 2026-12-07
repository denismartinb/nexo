import { useEffect, useRef, useState } from 'react'

type Frame = {
  revision: number; phase: 'agent' | 'manual' | 'approval' | 'finished'; title: string; url: string; jpeg?: string
  fields: { index: number; label: string }[]; forms: { index: number; method: string }[]
  approval?: { id: string; target: string; fields: string[] }; effect?: string
}
type FullFrame = Omit<Frame, 'fields' | 'forms' | 'approval'> & {
  frameSequence: number; width: number; height: number; reason?: string
  approval?: { id: string; target: string; label: string; fields: { name: string; value: string }[] }
}
import { useBrowserFrame } from './brisa/use-browser-frame'

type Post = <T>(path: string, data: unknown) => Promise<T>

function FullControls({ id, frame, active, post, update }: {
  id: string; frame: FullFrame; active: boolean; post: Post; update: (frame: FullFrame) => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const ws = useRef<WebSocket | null>(null)
  const queue = useRef<object[]>([])
  const inFlight = useRef(false)
  const revision = useRef(frame.revision)
  revision.current = Math.max(revision.current, frame.revision)
  const path = 'missions/' + id + '/browser/'
  const manual = active && frame.phase === 'manual'
  function flush() {
    const socket = ws.current
    if (socket?.readyState === WebSocket.OPEN && !inFlight.current && queue.current.length) {
      inFlight.current = true
      socket.send(JSON.stringify({ revision: revision.current, input: queue.current.shift() }))
    }
  }
  useEffect(() => {
    if (!manual) return
    const address = new URL('/v1/' + path + 'socket', location.href)
    address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(address)
    ws.current = socket
    socket.onopen = () => { setConnected(true); setError('') }
    socket.onmessage = event => {
      inFlight.current = false
      const next = JSON.parse(event.data) as { frame?: FullFrame; error?: string }
      if (next.frame) {
        revision.current = Math.max(revision.current, next.frame.revision)
        update(next.frame)
      }
      if (next.error) { queue.current = []; setError(next.error) }
      else if (next.frame?.phase === 'manual') flush()
      else queue.current = []
    }
    socket.onclose = () => { setConnected(false); if (ws.current === socket) setError('La conexión de entrada se cerró.') }
    return () => {
      ws.current = null
      inFlight.current = false
      queue.current = []
      socket.close()
      setConnected(false)
    }
  }, [manual, path])
  async function control(route: string, data = {}) {
    setBusy(true); setError('')
    try { update(await post<FullFrame>(path + route, { revision: frame.revision, ...data })) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Acción no disponible.') }
    finally { setBusy(false) }
  }
  function send(input: object) {
    if (!manual || !connected || queue.current.length >= 40) return
    queue.current.push(input)
    flush()
  }
  const image = frame.jpeg && <img src={'data:image/jpeg;base64,' + frame.jpeg}
    alt="Captura del navegador con los campos ocultos" style={{ display: 'block', width: '100%' }} />
  return <>
    <p>{frame.title} · {frame.url}</p>
    {active && frame.reason && <article className="panel stack"><h3>Necesito que inicies sesión</h3><p>{frame.reason}</p></article>}
    {manual && image ? <button type="button" className="button secondary" aria-label="Controlar navegador con ratón y teclado"
      disabled={!connected} style={{ padding: 0, width: '100%', display: 'block' }}
      onClick={event => {
        if (!event.detail) return
        const rect = event.currentTarget.getBoundingClientRect()
        send({ event: 'click',
          x: Math.max(0, Math.min(frame.width - 1, Math.floor((event.clientX - rect.left) * frame.width / rect.width))),
          y: Math.max(0, Math.min(frame.height - 1, Math.floor((event.clientY - rect.top) * frame.height / rect.height))) })
      }}
      onKeyDown={event => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing || event.key === 'Tab') return
        if (event.key.length === 1) { event.preventDefault(); send({ event: 'text', text: event.key }) }
        else if (/^(Enter|Escape|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(event.key)) {
          event.preventDefault(); send({ event: 'key', key: event.key })
        }
      }}>{image}</button> : image}
    {active && frame.phase === 'agent' && <button className="button secondary" disabled={busy}
      onClick={() => void control('takeover')}>Tomar el control</button>}
    {manual && <><small>Haz clic en la captura y escribe; los campos permanecen ocultos.</small>
      <button className="button secondary" disabled={busy} onClick={() => void control('release')}>Devolver el control</button></>}
    {active && frame.approval && <article className="panel stack">
      <h3>Aprobación · acción externa</h3>
      <p>{frame.approval.label} · {frame.approval.target}</p>
      {frame.approval.fields.length > 0 && <dl>{frame.approval.fields.map((field, index) =>
        <div key={index}><dt>{field.name}</dt><dd>{field.value}</dd></div>)}</dl>}
      <div className="card-top">{(['approve', 'reject'] as const).map(choice =>
        <button type="button" key={choice} className={'button ' + (choice === 'approve' ? 'primary' : 'secondary')}
          disabled={busy} onClick={() => void control('control', { kind: 'decision', id: frame.approval!.id, choice })}>
          {choice === 'approve' ? 'Aprobar acción' : 'Rechazar'}
        </button>)}</div>
    </article>}
    {error && <p role="alert">{error}</p>}
  </>
}

export function LiveBrowser({ id, post, active }: { id: string; active: boolean; post: Post }) {
  const streamed = useBrowserFrame(id) as Frame | FullFrame | undefined
  const [acted, setActed] = useState<{ id: string; frame: Frame | FullFrame }>()
  const notOlder = (next: Frame | FullFrame, previous?: Frame | FullFrame) => !previous || next.revision > previous.revision ||
    next.revision === previous.revision && ('frameSequence' in next ? next.frameSequence : 0) >= ('frameSequence' in previous ? previous.frameSequence : 0)
  const frame = acted?.id === id && notOlder(acted.frame, streamed) ? acted.frame : streamed
  const [field, setField] = useState('')
  const [value, setValue] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function update(next: Frame | FullFrame) {
    setActed(old => !old || old.id !== id || notOlder(next, old.frame) ? { id, frame: next } : old)
  }
  async function act(kind: string, params = {}) {
    if (!active || !frame) return
    setBusy(true); setError('')
    try {
      update(await post<Frame>('browser/' + id + '/action', { kind, revision: frame.revision, ...params }))
      setValue('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Acción no disponible.') }
    finally { setBusy(false) }
  }
  if (!frame && !active) return null
  return <section className="surface stack" aria-label="Navegador de la misión">
    <h2>Navegador de la misión</h2>
    {!frame && <p>Esperando la primera captura…</p>}
    {frame && ('frameSequence' in frame ? <FullControls id={id} frame={frame} active={active} post={post} update={update} /> : <><p>{frame.title} · {frame.url}</p>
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
    </>)}
    {error && <p role="alert">{error}</p>}
  </section>
}
