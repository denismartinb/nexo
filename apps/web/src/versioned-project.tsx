import { useEffect, useRef, useState } from 'react'
import { selectedProjectVersion } from './project-artifact'

type Version = { version: number; digest: string }
type Publication = Version & { slug: string; url: string }
type Project = { title: string; versions: Version[]; public: Publication | null; canPublish: boolean }
type Approval = Version & { approvalId: string; url: string; screenshotHref: string; action: 'publish' | 'rollback' }

async function projectRequest<T>(path: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal, ...(body !== undefined ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) })
  if (response.status === 204) return undefined as T
  const json = await response.json().catch(() => null)
  if (!response.ok || json === null) throw new Error(json?.error?.message ?? 'No se pudo abrir el proyecto.')
  return json as T
}

export function VersionedProject({ id, updated }: { id: string; updated: number }) {
  const root = '/v1/projects/' + encodeURIComponent(id)
  const [project, setProject] = useState<Project>()
  const [selected, setSelected] = useState<number | null>(null)
  const [mobile, setMobile] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [preview, setPreview] = useState<{ url: string; version: number; updated: number }>()
  const [error, setError] = useState('')
  const [slug, setSlug] = useState<string>()
  const [pending, setPending] = useState<Approval>()
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const version = selectedProjectVersion(project?.versions ?? [], selected)
  const build = root + '/versions/' + version

  useEffect(() => {
    const abort = new AbortController()
    void projectRequest<Project>(root, abort.signal).then(result => {
      if (!abort.signal.aborted) { setProject(result); setError('') }
    }).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [root, updated])
  useEffect(() => {
    if (!version) return
    const abort = new AbortController()
    void projectRequest<{ url: string }>(build + '/preview', abort.signal).then(({ url }) => {
      const target = new URL(url)
      if (target.origin === window.location.origin || target.protocol !== 'https:' || target.username || target.password) {
        throw new Error('La vista previa no está en un origen separado.')
      }
      if (!abort.signal.aborted) setPreview({ url, version, updated })
    }).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [build, version, updated])
  useEffect(() => {
    if (fullscreen && !dialog.current?.open) dialog.current?.showModal()
    else if (!fullscreen && dialog.current?.open) dialog.current.close()
  }, [fullscreen])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo completar la operación.') }
    finally { setBusy(false) }
  }

  function frame(title: string) {
    return preview && preview.version === version && preview.updated === updated ?
      <iframe key={preview.url} className="nx-web-frame" title={title} sandbox="allow-scripts"
        referrerPolicy="no-referrer" src={preview.url} style={mobile ? { width: 'min(100%, 390px)', marginInline: 'auto', display: 'block' } : undefined} />
      : <p role="status">Abriendo vista previa…</p>
  }

  return <section className="nx-web-preview stack" aria-label="Vista previa versionada">
    {error && <p role="alert">{error}</p>}
    {project && version !== undefined && <>
      <div className="nx-preview-toolbar">
        <label>Versión <select value={selected ?? ''} onChange={event => { setPending(undefined); setError(''); setSelected(event.target.value ? Number(event.target.value) : null) }}>
          <option value="">Última · v{project.versions[0]?.version}</option>
          {project.versions.map(item => <option key={item.version} value={item.version}>v{item.version}</option>)}
        </select></label>
        <div role="group" aria-label="Tamaño de pantalla">
          <button type="button" className="button secondary" aria-pressed={!mobile} onClick={() => setMobile(false)}>Escritorio</button>
          <button type="button" className="button secondary" aria-pressed={mobile} onClick={() => setMobile(true)}>Móvil</button>
        </div>
        <button type="button" className="button secondary" onClick={() => setFullscreen(true)}>Pantalla completa</button>
      </div>
      {!fullscreen && frame('Vista privada de ' + project.title)}
      <dialog ref={dialog} className="nx-preview-overlay" aria-label="Vista previa a pantalla completa" onClose={() => setFullscreen(false)}>
        <header><strong>{project.title}</strong><button type="button" autoFocus className="button secondary" onClick={() => setFullscreen(false)}>Cerrar vista previa</button></header>
        {fullscreen && frame('Vista privada a pantalla completa de ' + project.title)}
      </dialog>
      <a className="button secondary" href={build + '/source.zip'} download>Descargar código fuente (.zip)</a>
      {project.canPublish && <section className="stack" aria-label="Publicación del proyecto">
        {project.public && <p>Sitio publicado en <a href={project.public.url} target="_blank" rel="noreferrer">{project.public.url}</a> · v{project.public.version}</p>}
        <label>Nombre del sitio <input value={slug ?? project.public?.slug ?? ''} onChange={event => { setSlug(event.target.value); setPending(undefined) }} /></label>
        <div className="inline">
          <button type="button" disabled={busy} onClick={() => void run(async () => setPending(await projectRequest(root + '/publish', undefined,
            { version, slug: slug?.trim() || project.public?.slug })))}>Revisar publicación</button>
          {project.public && project.public.version !== version && <button type="button" disabled={busy} onClick={() => void run(async () =>
            setPending(await projectRequest(root + '/rollback', undefined, { version })))}>Revisar vuelta a esta versión</button>}
          {project.public && <button type="button" disabled={busy} onClick={() => {
            if (window.confirm('¿Retirar este sitio de internet?')) void run(async () => {
              await projectRequest(root + '/unpublish', undefined, {})
              setPending(undefined); setProject(await projectRequest(root))
            })
          }}>Despublicar</button>}
        </div>
        {pending && <div className="stack" aria-label="Confirmar publicación">
          <p>¿Publicar la versión {pending.version} en {pending.url}?</p>
          <img src={pending.screenshotHref} className="nx-project-frame" alt="Captura de la versión que se publicará" />
          <p>Nexo comprobó la integridad de los archivos y que la captura es un PNG válido. La captura no acredita una revisión independiente de calidad.</p>
          <p>SHA-256: <code>{pending.digest}</code></p>
          <div className="inline">
            <button type="button" disabled={busy} onClick={() => void run(async () => {
              const { approvalId, version: approvedVersion, digest } = pending
              const consent = { approvalId, version: approvedVersion, digest }
              await projectRequest(root + '/approve', undefined, consent)
              await projectRequest(root + '/' + pending.action, undefined, consent)
              setPending(undefined); setProject(await projectRequest(root))
            })}>Aprobar y publicar</button>
            <button type="button" disabled={busy} onClick={() => setPending(undefined)}>Cancelar</button>
          </div>
        </div>}
      </section>}
    </>}
  </section>
}
