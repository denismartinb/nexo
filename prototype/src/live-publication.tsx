import { useEffect, useState } from 'react'
import { publicationLabels, publicationOptions, type PublicationAction } from './publication-actions'

type Target = { origin: string }
type Revision = { mission: string; goal: string; version: number; sha256: string }
export type PublicationCard = { id: string; mission: string; action: PublicationAction; revision: Revision; replaces: Revision | null; destination: Target; expiresAt: number }
type Publication = { destination: Target; current: (Revision & { verified: boolean }) | null; busy: boolean; canWithdraw: boolean; canRestore: boolean;
  result: 'verified' | 'unverified' | 'uncertain' | 'invalid' | null }

export function LivePublication({ id, generation, request, attention, onRequest }: {
  id: string; generation: string; request: <T>(path: string, init?: RequestInit) => Promise<T>;
  attention: PublicationCard | null; onRequest: (card: PublicationCard) => void
}) {
  const [publication, setPublication] = useState<Publication>()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const path = 'projects/' + id + '/publication'
  useEffect(() => {
    const controller = new AbortController()
    const poll = () => void request<Publication>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setPublication(value)
    }).catch(() => { if (!controller.signal.aborted) setPublication(undefined) })
    poll()
    const timer = window.setInterval(poll, 8000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [path, generation, request, attention?.id])
  async function submit(action: PublicationAction) {
    setSending(true); setError('')
    try {
      const card = await request<PublicationCard>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      onRequest(card)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo solicitar la aprobación.') }
    finally { setSending(false) }
  }
  if (!publication) return null
  const current = publication.current
  const options = publicationOptions(publication)
  const locked = sending || !!attention || publication.busy || publication.result === 'uncertain'
  return <div className="stack" aria-label="Publicación en Internet">
    {current && <p>En la URL pública: {current.goal} · v{current.version} · {current.verified ? 're-test aprobado' : 're-test no aprobado'}.
      {' '}<a href={publication.destination.origin}>Abrir sitio público</a></p>}
    {publication.result === 'uncertain' && <p role="alert">Hosting no confirmó el último release. Comprueba el destino antes de continuar.</p>}
    {error && <p role="alert">{error}</p>}
    {attention?.mission === id && <p role="status">Solicitud recibida. <a href="#atencion">Pendiente de aprobación en Atención</a>.</p>}
    <button type="button" disabled={locked} onClick={() => void submit('publish')}>{publicationLabels.publish}</button>
    {options.length > 0 && <details>
      <summary>Retirar publicación / volver a versión anterior</summary>
      <div className="stack">
        {options.map(action => <button key={action} type="button" disabled={locked} onClick={() => void submit(action)}>{publicationLabels[action]}</button>)}
      </div>
    </details>}
  </div>
}

export function PublicationAttention({ card, busy, resolve }: {
  card: PublicationCard; busy: boolean; resolve: (card: PublicationCard, choice: 'approve' | 'reject') => void
}) {
  return <section className="surface stack" aria-label="Aprobación de publicación">
    <h2>Aprobación · {publicationLabels[card.action]}</h2>
    <p>{card.revision.goal} · versión v{card.revision.version}</p>
    <p style={{ overflowWrap: 'anywhere' }}>SHA-256: <code>{card.revision.sha256}</code></p>
    <p>Destino: <a href={card.destination.origin}>{card.destination.origin}</a></p>
    {card.replaces && card.action !== 'withdraw' && <p>Reemplaza el sitio activo: {card.replaces.goal} · v{card.replaces.version}.</p>}
    <p>{card.action === 'withdraw' ? 'El sitio dejará de ser accesible en Internet.' : 'El sitio quedará accesible para cualquier persona.'}</p>
    <div className="card-top">
      <button type="button" className="button primary" disabled={busy} onClick={() => resolve(card, 'approve')}>Aprobar</button>
      <button type="button" className="button secondary" disabled={busy} onClick={() => resolve(card, 'reject')}>Rechazar</button>
    </div>
  </section>
}
