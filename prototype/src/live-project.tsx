import { useEffect, useState } from 'react'

type Build = { digest: string; files: Record<string, string>; logs: string }
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

export function LiveProject({ id, digest, request }: { id: string; digest: string; request: Request }) {
  const [build, setBuild] = useState<Build>()
  const [file, setFile] = useState('src/App.jsx')
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void request<Build>('projects/' + id + '/build', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setBuild(result)
    }).catch(() => { if (!controller.signal.aborted) setError('No se pudo leer la compilación privada.') })
    return () => controller.abort()
  }, [id, digest, request])
  return <section className="surface stack" aria-label="Workspace del proyecto">
    <h2>Workspace del proyecto</h2>
    {error && <p role="alert">{error}</p>}
    {!build && !error && <p role="status">Leyendo archivos y pruebas…</p>}
    {build && <div className="demo-columns">
      <div className="stack">
        <label>Archivo <select value={file} onChange={event => setFile(event.target.value)}>
          {Object.keys(build.files).sort().map(name => <option key={name}>{name}</option>)}
        </select></label>
        <pre className="demo-code"><code>{build.files[file]}</code></pre>
      </div>
      <div className="stack">
        <h3>Registro de pruebas</h3>
        <small>Compilación privada · SHA-256 {build.digest.slice(0, 12)}</small>
        <pre className="demo-code">{build.logs}</pre>
      </div>
    </div>}
  </section>
}
