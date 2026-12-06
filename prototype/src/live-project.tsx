import { useEffect, useRef, useState } from 'react'
import { HtmlPreview } from './web-preview-view'

type Preview = { digest: string; sha256: string; passed: number }
type Release = { active: number; generation: string; revisions: { version: number }[] }
type Build = { digest: string; files: Record<string, string>; logs: string; preview?: Preview; release?: Release }
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export function LiveProject({ id, digest, updated, request }: { id: string; digest: string; updated: number; request: Request }) {
  const [build, setBuild] = useState<Build>()
  const [file, setFile] = useState('src/App.jsx')
  const [tab, setTab] = useState<'preview' | 'code'>('preview')
  const [fullscreen, setFullscreen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [releaseHtml, setReleaseHtml] = useState('')
  const [error, setError] = useState('')
  const [changing, setChanging] = useState(false)
  const path = 'projects/' + id
  useEffect(() => {
    const controller = new AbortController()
    void request<Build>(path + '/build', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setBuild(result); setError('') }
    }).catch(() => { if (!controller.signal.aborted) setError('No se pudo leer la compilación privada.') })
    return () => controller.abort()
  }, [path, digest, updated, request])
  useEffect(() => {
    if (build && !build.files[file]) setFile(Object.keys(build.files)[0] ?? '')
  }, [build, file])
  useEffect(() => {
    if (!build?.release) { setReleaseHtml(''); return }
    const controller = new AbortController()
    void fetch('/v1/' + path + '/release', { signal: controller.signal, cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error(); return response.text() })
      .then(setReleaseHtml).catch(() => { if (!controller.signal.aborted) setReleaseHtml('') })
    return () => controller.abort()
  }, [build?.release, path])
  useEffect(() => {
    if (fullscreen && !dialog.current?.open) dialog.current?.showModal()
    else if (!fullscreen && dialog.current?.open) dialog.current.close()
  }, [fullscreen])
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
  const preview = <>{build?.preview?.digest === digest
      ? <img className="nx-project-frame" src={'/v1/' + path + '/screenshot?digest=' + digest} alt="Vista previa de la web comprobada por Chromium" />
      : <p role="status">La vista previa aparecerá cuando termine la comprobación del navegador.</p>}</>
  return <section className="surface stack" aria-label="Workspace del proyecto">
    <h2>Workspace del proyecto</h2>
    {error && <p role="alert">{error}</p>}
    {!build && !error && <p role="status">Leyendo archivos y pruebas…</p>}
    {releaseHtml && <HtmlPreview html={releaseHtml} title="Vista previa del proyecto web" />}
    {build && !releaseHtml && <div className="nx-project-preview">
      <div className="nx-preview-toolbar"><div className="nx-preview-tabs" role="group" aria-label="Vista del proyecto web">
        <button type="button" aria-pressed={tab === 'preview'} onClick={() => setTab('preview')}>Vista previa</button>
        <button type="button" aria-pressed={tab === 'code'} onClick={() => setTab('code')}>Código</button>
      </div><button type="button" className="button secondary nx-fullscreen" onClick={() => setFullscreen(true)}>Abrir en pantalla completa</button></div>
      {tab === 'preview' ? preview : <div className="stack"><label>Archivo<select value={file} onChange={event => setFile(event.target.value)}>
        {Object.keys(build.files).sort().map(name => <option key={name}>{name}</option>)}
      </select></label><pre className="demo-code nx-web-code"><code>{build.files[file]}</code></pre></div>}
      {build.preview?.digest === digest && <p>{build.preview.passed} comprobaciones aprobadas · SHA-256 {build.preview.sha256.slice(0, 12)}</p>}
    </div>}
    <dialog ref={dialog} className="nx-preview-overlay" aria-label="Vista previa de la web" onClose={() => setFullscreen(false)}>
      <header><strong>Vista previa de la web</strong><button type="button" autoFocus className="button secondary" onClick={() => setFullscreen(false)}>Cerrar vista previa</button></header>{preview}
    </dialog>
    {build?.release && <div className="stack">
      <h3>Despliegue privado v{build.release.active}</h3>
      <p>Versión activa verificada después del despliegue. No publicada en internet.</p>
      <a href={'/v1/' + path + '/release'}>Descargar HTML privado</a>
      {build.release.revisions.filter(item => item.version !== build.release?.active).map(item =>
        <button key={item.version} type="button" disabled={changing}
          onClick={() => void rollback(item.version, build.release!.generation)}>Activar v{item.version}</button>)}
    </div>}
    {build && <details className="nx-build-details"><summary>Archivos y registro de pruebas</summary>
      <p>Compilación privada · SHA-256 {build.digest.slice(0, 12)}</p><pre className="demo-code">{build.logs}</pre>
    </details>}
  </section>
}
