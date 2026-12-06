import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { request, sessionUserKey } from '../client'

const labels: Record<string, string> = {
  'mission.decision': 'Decisión de misión', 'canvas.decision': 'Decisión del lienzo',
  'project.release': 'Activación privada de proyecto', 'project.rollback': 'Cambio de versión privada',
  'browser.decision': 'Decisión del navegador', 'browser.completed': 'Operación de navegador completada', 'browser.submit': 'Envío desde el navegador',
  'email.decision': 'Decisión de correo', 'email.delivery': 'Entrega de correo', 'site.release': 'Publicación privada de sitio',
}
const results: Record<string, string> = { approve: 'Aprobada', reject: 'Rechazada', completed: 'Completada',
  sent: 'Enviado', 'dry-run': 'Simulado', uncertain: 'No confirmado' }
const dates = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' })
type Page = { entries: { id: string; at: number; actor: string; action: string; resource: string; result: string; approvedBy?: string }[]; next: string | null }

export function Audit() {
  const user = sessionUserKey()
  const [cursors, setCursors] = useState<string[]>([])
  const cursor = cursors.at(-1)
  const page = useQuery({ queryKey: ['brisa', user, 'audit', cursor],
    queryFn: ({ signal }) => request<Page>('audit' + (cursor ? '?before=' + encodeURIComponent(cursor) : ''), { signal }),
    retry: false, gcTime: 0 })
  return <section className="surface stack" aria-label="Registro de auditoría">
    <h3>Registro de auditoría</h3>
    <p>Consulta las acciones de Nexo y quién tomó cada decisión.</p>
    {page.isPending && <p role="status">Leyendo tu actividad…</p>}
    {page.isError && <div role="alert"><p>No se pudo leer el registro.</p><button className="button" onClick={() => void page.refetch()}>Reintentar</button></div>}
    {page.data && (page.data.entries.length ? <ol className="stack">{page.data.entries.map(entry => <li key={entry.id}>
      <strong>{labels[entry.action] ?? entry.action}</strong> · {results[entry.result] ?? entry.result}
      <p><time dateTime={new Date(entry.at).toISOString()}>{dates.format(entry.at)}</time> · {entry.actor === 'nexo' ? 'Nexo' : entry.actor === user ? 'Tú' : entry.actor}</p>
      {entry.approvedBy && <p className="muted">Aprobó: {entry.approvedBy === user ? 'Tú' : entry.approvedBy}</p>}
      <small className="muted" title={entry.resource}>Referencia: {entry.resource.slice(0, 12)}</small>
    </li>)}</ol> : <p>Todavía no hay acciones registradas.</p>)}
    {cursors.length > 0 && <button className="button" onClick={() => setCursors(current => current.slice(0, -1))}>Anterior</button>}
    {page.data?.next && <button className="button" onClick={() => setCursors(current => [...current, page.data!.next!])}>Más antiguas</button>}
  </section>
}
