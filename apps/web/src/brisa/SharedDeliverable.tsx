import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { deliverableCsp, type DeliverableView } from '../deliverable-contract'
import { ArtifactChart, ArtifactFrame, ArtifactTable } from './DeliverableContent'
import s from './Deliverables.module.css'

function sharedHtml(content: string) {
  const vars = getComputedStyle(document.documentElement)
  const colors = ['--nx-ground', '--nx-ink', '--nx-muted', '--nx-accent', '--nx-line-15']
    .map(key => key + ':' + vars.getPropertyValue(key)).join(';')
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${deliverableCsp}"><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>:root{${colors}}body{margin:0;padding:16px;color:var(--nx-ink);background:var(--nx-ground);font:15px system-ui}svg{max-width:100%;height:auto}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid var(--nx-line-15);text-align:left;padding:8px;overflow-wrap:anywhere}</style>
    </head><body>${content}</body></html>`
}

function SharedData({ value }: { value: Extract<DeliverableView, { kind: 'chart' | 'table' }> }) {
  const preview = useRef<HTMLDivElement>(null)
  const [html, setHtml] = useState<string>()
  useLayoutEffect(() => {
    const node = preview.current!
    const update = () => setHtml(sharedHtml(node.innerHTML))
    const observer = new MutationObserver(update)
    observer.observe(node, { childList: true, attributes: true, subtree: true })
    update()
    return () => observer.disconnect()
  }, [value])
  return <>
    <div ref={preview} className={s.serialization} aria-hidden="true" inert>
      {value.kind === 'chart' ? <>
        <ArtifactChart chart={value.chart} fixed />
        <ArtifactTable columns={['Categoría', value.chart.label]} rows={value.chart.points.map(point => [point.category, point.value])} sortable={false} />
      </> : <ArtifactTable columns={value.columns} rows={value.rows} sortable={false} />}
    </div>
    {html && <ArtifactFrame title={value.title} html={html} />}
  </>
}

export function SharedDeliverable() {
  const token = useLocation().hash.slice(1)
  const [result, setResult] = useState<{ token: string; value?: DeliverableView }>()
  useEffect(() => {
    if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) return
    const controller = new AbortController()
    fetch('/v1/shared/artifacts', { signal: controller.signal, credentials: 'omit', cache: 'no-store',
      referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + token } })
      .then(async response => {
        if (!response.ok) throw new Error()
        setResult({ token, value: await response.json() as DeliverableView })
      }).catch(() => { if (!controller.signal.aborted) setResult({ token }) })
    return () => controller.abort()
  }, [token])
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token) || result?.token === token && !result.value)
    return <main className={s.sharedPage}><h1>Este enlace no está disponible</h1><p>Pide un enlace nuevo a quien compartió el entregable.</p></main>
  const value = result?.token === token ? result.value : undefined
  if (!value) return <main className={s.sharedPage} role="status">Abriendo el entregable…</main>
  return <main className={s.sharedPage}><p className={s.eyebrow}>Solo lectura · Versión {value.version}</p>
    <h1>{value.title}</h1>
    {'html' in value ? <ArtifactFrame title={value.title} html={value.html} /> : <SharedData key={token} value={value} />}
  </main>
}
