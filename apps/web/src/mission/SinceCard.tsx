import { useState } from 'react'
import type { SinceSummary } from '@nexo/contracts/v21'
import s from './ficha.module.css'

export function SinceCard({ summary, markSeen }: {
  summary: SinceSummary; markSeen: (missionId: string, throughSeq: number) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function acknowledge() {
    if (!summary.throughSeq) return
    setBusy(true)
    setError(false)
    try { await markSeen(summary.missionId, summary.throughSeq) }
    catch { setError(true) }
    finally { setBusy(false) }
  }
  return <section className={s.since} aria-labelledby="mission-since">
    <h2 id="mission-since">Mientras no estabas</h2>
    <ul>{summary.items.map(item => <li key={item.id}>{item.text}</li>)}</ul>
    <button type="button" className="button secondary" disabled={busy} onClick={() => void acknowledge()}>Entendido</button>
    {error && <p role="status">No he podido marcar los hitos como vistos. Inténtalo de nuevo.</p>}
  </section>
}
