import { useEffect, useState } from 'react'

type Revision = { version: number; digest: string; author: string; createdAt: number; title: string; checkedAt?: number }
type Approval = { id: string; version: number; digest: string; expiresAt: number; result?: 'approve' | 'reject' }
type Canvas = { revisions: Revision[]; approvals: Approval[]; active?: number }
type Request = <T>(path: string, init?: RequestInit) => Promise<T>
type Post = <T>(path: string, data: unknown) => Promise<T>

function ProjectSource({ url, checkedAt }: { url: string; checkedAt?: number }) {
  const [source, setSource] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    void fetch(url, { signal: abort.signal, cache: 'no-store' }).then(async res => {
      if (!res.ok || !res.headers.get('Content-Type')?.includes('text/html')) throw new Error()
      setSource(await res.text())
    }).catch(() => { if (!abort.signal.aborted) setError(true) })
    return () => abort.abort()
  }, [url])
  return <div className="stack">
    <h3>Archivos</h3>
    <details open><summary>index.html</summary>
      {error ? <p role="alert">No se pudo leer el archivo.</p> : <pre className="demo-code"><code>{source || 'Cargando archivo…'}</code></pre>}
    </details>
    <h3>Verificación</h3>
    <p>{checkedAt ? 'HTML renderizado por Chromium en una sesión aislada. ' + new Date(checkedAt).toLocaleString('es') : 'Esta versión no tiene una verificación de navegador registrada.'}</p>
  </div>
}

export function LiveCanvas({ id, request, post, deliverables = false, completed = false, project = false }: {
  id: string; request: Request; post: Post; deliverables?: boolean; completed?: boolean; project?: boolean
}) {
  const [canvas, setCanvas] = useState<Canvas>()
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = 'canvas/' + id
  useEffect(() => {
    const abort = new AbortController()
    void request<Canvas>(path, { signal: abort.signal }).then(setCanvas).catch(reason => {
      if (!abort.signal.aborted) setError(reason.message)
    })
    return () => abort.abort()
  }, [path, request])
  async function act(suffix: string, body: unknown) {
    setBusy(true); setError('')
    try {
      const next = await post<Canvas>(path + suffix, body)
      setCanvas(next)
      if (suffix === '/generate') setVersion(next.revisions.at(-1)?.version ?? 0)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo actualizar el Lienzo.') }
    finally { setBusy(false) }
  }
  const chosen = canvas?.revisions.find(item => item.version === (version || canvas.revisions.at(-1)?.version))
  const preview = '/v1/' + path + '/preview/'
  if (deliverables) return <div className="stack">
    {error && <p role="alert">{error}</p>}
    {canvas?.revisions.map(item => <article className="panel live-step" key={item.version}>
      <strong>{item.title} · v{item.version}{canvas.active === item.version && ' · Activa en privado'}</strong>
      <a className="button secondary compact" href={'/v1/' + path + '/download/' + item.version}>Descargar HTML</a>
    </article>)}
    {canvas && !canvas.revisions.length && <p>No hay versiones HTML.</p>}
  </div>
  return <section className="surface stack" aria-label={project ? 'Proyecto web estático' : 'Lienzo versionado'}>
    <h2>{project ? 'Proyecto web estático' : 'Lienzo versionado'}</h2>
    <p>{project ? 'Código HTML generado y vista privada. No ejecuta código de servidor ni publica en internet.'
      : 'Genera una página a partir del resultado de la misión. El acceso es privado; no se publica en internet.'}</p>
    {error && <p role="alert">{error}</p>}
    <button className="button primary" disabled={busy || !canvas || !completed} onClick={() => void act('/generate', {})}>Generar versión</button>
    {!completed && <small>Disponible cuando la misión termine.</small>}
    {canvas?.active && <p>Versión privada activa: <a href={preview + 'active'} target="_blank" rel="noreferrer">v{canvas.active} · abrir entregable</a></p>}
    {chosen && <>
      <label>Versión <select value={chosen.version} onChange={event => setVersion(Number(event.target.value))}>
        {canvas?.revisions.map(item => <option value={item.version} key={item.version}>v{item.version} · {item.title}</option>)}
      </select></label>
      <small>{chosen.author} · SHA-256 {chosen.digest.slice(0, 12)}</small>
      {chosen.checkedAt && <p role="status">Página verificada en el navegador aislado.</p>}
      <div className={project ? 'demo-columns' : undefined}>
        {project && <ProjectSource key={chosen.version} url={preview + chosen.version} checkedAt={chosen.checkedAt} />}
        <iframe title={'Vista privada v' + chosen.version} src={preview + chosen.version} sandbox="" style={{ width: '100%', minHeight: 280, border: 0 }} />
      </div>
      <a className="button secondary" href={preview + chosen.version} target="_blank" rel="noreferrer">Ampliar vista privada</a>
      <a className="button secondary" href={'/v1/' + path + '/download/' + chosen.version}>Descargar HTML</a>
      {canvas?.active !== chosen.version && <button className="button secondary" disabled={busy}
        onClick={() => void act('/request', { version: chosen.version })}>Pedir aprobación para activar v{chosen.version} en privado</button>}
    </>}
    {canvas?.approvals.filter(item => !item.result && item.expiresAt > Date.now()).map(item =>
      <article className="panel stack" key={item.id}>
        <h3>Aprobación · entregable privado v{item.version}</h3>
        <p>Activa esta versión en el enlace privado. No cambia la visibilidad en internet. SHA-256 {item.digest.slice(0, 12)}.</p>
        <div className="card-top">
          <button className="button primary" disabled={busy} onClick={() => void act('/resolve', { approval: item.id, choice: 'approve' })}>Aprobar activación privada</button>
          <button className="button secondary" disabled={busy} onClick={() => void act('/resolve', { approval: item.id, choice: 'reject' })}>Rechazar</button>
        </div>
      </article>)}
  </section>
}
