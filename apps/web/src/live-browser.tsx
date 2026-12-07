import { useEffect, useRef, useState } from 'react'
import { isFullFrame, publishBrowserFrame, useBrowserFrame, type BrowserFrame, type FullFrame, type LegacyFrame } from './brisa/use-browser-frame'
import { BrowserApproval } from './ui/BrowserCard'

type Post = <T>(path: string, data: unknown) => Promise<T>

function FullControls({ id, frame, active, post, update }: {
  id: string; frame: FullFrame; active: boolean; post: Post; update: (frame: FullFrame) => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [target, setTarget] = useState('')
  const ws = useRef<WebSocket | null>(null)
  const screenshot = useRef<HTMLImageElement>(null)
  const queue = useRef<object[]>([])
  const inFlight = useRef(false)
  const revision = useRef(frame.revision)
  revision.current = Math.max(revision.current, frame.revision)
  const path = 'missions/' + id + '/browser/'
  const manual = active && (frame.manualControl ?? frame.phase === 'manual')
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
    let reconnect: ReturnType<typeof setTimeout> | undefined
    function connect() {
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
        else if (next.frame && (next.frame.manualControl ?? next.frame.phase === 'manual')) flush()
        else queue.current = []
      }
      socket.onclose = () => {
        if (ws.current !== socket) return
        inFlight.current = false
        queue.current = []
        setConnected(false)
        setError('La conexión de entrada se cerró.')
        reconnect = setTimeout(connect, 1000)
      }
    }
    connect()
    return () => {
      clearTimeout(reconnect)
      const socket = ws.current
      ws.current = null
      inFlight.current = false
      queue.current = []
      socket?.close()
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
  const image = frame.jpeg && <img ref={screenshot} src={'data:image/jpeg;base64,' + frame.jpeg}
    alt="Captura del navegador con los campos ocultos" style={{ display: 'block', width: '100%' }} />
  return <>
    <p>{frame.title} · {frame.url}</p>
    {active && frame.reason && <article className="panel stack"><h3>Necesito que inicies sesión</h3><p>{frame.reason}</p></article>}
    {manual && image ? <button type="button" className="button secondary" aria-label="Controlar navegador con ratón y teclado"
      disabled={!connected} style={{ padding: 0, width: '100%', display: 'block' }}
      onClick={event => {
        if (!event.detail) return
        const rect = screenshot.current?.getBoundingClientRect()
        if (!rect?.width || !rect.height || event.clientX < rect.left || event.clientX >= rect.right ||
          event.clientY < rect.top || event.clientY >= rect.bottom) return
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
    {manual && <><form className="form-stack" onSubmit={event => {
      event.preventDefault()
      void control('control', { kind: 'navigate', url: target })
    }}>
      <label>Dirección HTTPS<input type="url" required value={target} onChange={event => setTarget(event.target.value)} /></label>
      <button className="button secondary" disabled={busy || frame.phase === 'approval'}>Abrir dirección</button>
    </form><small>Selecciona un campo en la captura y escribe; los campos permanecen ocultos.</small>
      <input type="password" aria-label="Escribir en el navegador" autoComplete="off" disabled={!connected} maxLength={1000}
        onChange={event => {
          if ((event.nativeEvent as InputEvent).isComposing) return
          send({ event: 'text', text: event.currentTarget.value })
          event.currentTarget.value = ''
        }}
        onCompositionEnd={event => {
          if (event.currentTarget.value) send({ event: 'text', text: event.currentTarget.value })
          event.currentTarget.value = ''
        }}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && /^(Enter|Backspace|Delete)$/.test(event.key)) {
            event.preventDefault(); send({ event: 'key', key: event.key })
          }
        }} />
      <button className="button secondary" disabled={busy} onClick={() => void control('release')}>Devolver el control</button></>}
    {active && frame.phase !== 'finished' && <button className="button secondary" disabled={busy}
      onClick={() => void control('control', { kind: 'close' })}>Cerrar navegador</button>}
    {active && <BrowserApproval id={id} frame={frame} />}
    {(error || frame.navigationError) && <p role="alert">{error || frame.navigationError}</p>}
  </>
}

export function LiveBrowser({ id, post, active }: { id: string; active: boolean; post: Post }) {
  const frame = useBrowserFrame(id)
  const [field, setField] = useState('')
  const [value, setValue] = useState('')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function update(next: BrowserFrame) { publishBrowserFrame(id, next) }
  async function act(kind: string, params = {}) {
    if (!active || !frame || isFullFrame(frame)) return
    setBusy(true); setError('')
    try {
      update(await post<LegacyFrame>('browser/' + id + '/action', { kind, revision: frame.revision, ...params }))
      setValue('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Acción no disponible.') }
    finally { setBusy(false) }
  }
  if (!frame && !active) return null
  return <section className="surface stack" aria-label="Navegador de la misión">
    <h2>Navegador de la misión</h2>
    {!frame && <p>Esperando la primera captura…</p>}
    {frame && (isFullFrame(frame) ? <FullControls id={id} frame={frame} active={active} post={post} update={update} /> : <><p>{frame.title} · {frame.url}</p>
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
