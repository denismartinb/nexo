import { useEffect, useState, type FormEvent } from 'react'
import { LiveProjectProgress } from './live-project-progress'
import type { ProjectProgress } from './project-progress'
import { LivePublication, type PublicationCard } from './live-publication'

type Preview = { digest: string; sha256: string; passed: number }
type Release = { active: number; generation: string; revisions: { version: number }[] }
type Build = { digest: string; files: Record<string, string>; logs: string; preview?: Preview; release?: Release }
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export function LiveProject({ id, digest, updated, request, editable, revise, progress, state, attention, onPublication }: {
  id: string; digest?: string; updated: number; request: Request; editable: boolean
  revise: (text: string, generation: string) => Promise<number | undefined>
  progress?: ProjectProgress; state: string
  attention: PublicationCard | null; onPublication: (card: PublicationCard) => void
}) {
  const [build, setBuild] = useState<Build>()
  const [file, setFile] = useState('src/App.jsx')
  const [error, setError] = useState('')
  const [changing, setChanging] = useState(false)
  const [change, setChange] = useState('')
  const [received, setReceived] = useState<number>()
  const path = 'projects/' + id
  useEffect(() => {
    const controller = new AbortController()
    void request<Build>(path + '/build', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setBuild(result); setError('') }
    }).catch(() => { if (!controller.signal.aborted) setError('No se pudo leer la compilación privada.') })
    return () => controller.abort()
  }, [path, digest, updated, request])
  async function rollback(version: number, generation: string) {
    if (!window.confirm('¿Activar y volver a probar la versión privada v' + version + '?')) return
    setChanging(true)
    try {
      const release = await request<Release>(path + '/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version, generation }) })
      setBuild(current => current && { ...current, release })
      setError('')
    } catch { setError('No se pudo cambiar la versión privada.') }
    finally { setChanging(false) }
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    const text = change.trim()
    if (!text || !build?.release || !editable || changing) return
    setChanging(true)
    setReceived(undefined)
    try {
      setReceived((await revise(text, build.release.generation)) ?? build.release.revisions.length + 1)
      setChange(''); setError('')
    }
    catch { setError('No se pudo iniciar la revisión del proyecto.') }
    finally { setChanging(false) }
  }
  return <section className="surface stack" aria-label="Workspace del proyecto">
    <h2>Workspace del proyecto</h2>
    {received && progress?.stage !== 'done' && state !== 'failed' && state !== 'cancelled' &&
      <p role="status">Cambio recibido · v{received} en curso</p>}
    {progress && <LiveProjectProgress progress={progress} state={state} />}
    {error && <p role="alert">{error}</p>}
    {!build && !error && <p role="status">Leyendo archivos y pruebas…</p>}
    {build?.preview && build.preview.digest === digest && <div className="stack">
      <h3>Vista comprobada por Chromium</h3>
      <p>{build.preview.passed} comprobaciones aprobadas · SHA-256 {build.preview.sha256.slice(0, 12)}</p>
      <img src={'/v1/' + path + '/screenshot?digest=' + digest} alt="Captura privada de la web en Chromium" style={{ width: '100%' }} />
    </div>}
    {build?.release && <div className="stack">
      <h3>Despliegue privado v{build.release.active}</h3>
      <p>Versión privada activa verificada después del despliegue.</p>
      <a href={'/v1/' + path + '/release'}>Descargar HTML privado</a>
      <LivePublication id={id} generation={build.release.generation} request={request} attention={attention} onRequest={onPublication} />
      {build.release.revisions.filter(item => item.version !== build.release?.active).map(item =>
        <button key={item.version} type="button" disabled={changing || !editable}
          onClick={() => void rollback(item.version, build.release!.generation)}>Activar v{item.version}</button>)}
      {editable && build.release.revisions.length < 12 && <form className="form-stack" onSubmit={submit}>
        <label>Cambio sobre la versión activa<textarea rows={2} maxLength={900} required
          value={change} onChange={event => setChange(event.target.value)} /></label>
        <button className="button primary" disabled={changing || !change.trim()}>Pedir cambio</button>
      </form>}
    </div>}
    {build && <div className="demo-columns">
      <div className="stack">
        <label>Archivo <select value={file} onChange={event => setFile(event.target.value)}>
          {Object.keys(build.files).sort().map(name => <option key={name}>{name}</option>)}
        </select></label>
        <pre className="demo-code" tabIndex={0} role="region" aria-label="Código del archivo"><code>{build.files[file]}</code></pre>
      </div>
      <div className="stack">
        <h3>Registro de pruebas</h3>
        <small>Compilación privada · SHA-256 {build.digest.slice(0, 12)}</small>
        <pre className="demo-code" tabIndex={0} role="region" aria-label="Salida de las pruebas">{build.logs}</pre>
      </div>
    </div>}
  </section>
}
