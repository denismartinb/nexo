// P20 · GitHub de solo lectura: a qué cuentas de GitHub tiene acceso Nexo, darlo y quitarlo.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { del, optionalRequest, sessionUserKey } from '../client'

type GitHubState = { configured: boolean; installations: { installationId: number; account: string; usedAt: number }[] }
const date = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium' })

export function GitHubConnection() {
  const key = ['brisa', sessionUserKey(), 'github']
  const cache = useQueryClient()
  const state = useQuery({ queryKey: key, queryFn: async ({ signal }) => (await optionalRequest<GitHubState>('github', { signal })) ?? null })
  const [busy, setBusy] = useState<number | null>(null), [error, setError] = useState('')
  const data = state.data
  if (!data || (!data.configured && !data.installations.length)) return null
  async function remove(id: number) {
    setBusy(id); setError('')
    try { await del('github/' + id); await cache.invalidateQueries({ queryKey: key }) }
    catch { setError('No he podido quitar el acceso. Vuelve a intentarlo.') }
    finally { setBusy(null) }
  }
  return <section className="stack" aria-labelledby="github-title">
    <h3 id="github-title">GitHub</h3>
    <p>Solo lectura: repos, releases y GitHub Actions. Nexo nunca escribe en GitHub.</p>
    {data.installations.length ? <ul>{data.installations.map(row => <li key={row.installationId}>
      <strong>{row.account}</strong> <span className="muted">· usado el {date.format(row.usedAt)}</span>{' '}
      <button className="button secondary" type="button" disabled={busy === row.installationId} onClick={() => void remove(row.installationId)}>Quitar acceso a {row.account}</button>
    </li>)}</ul> : <p className="muted">Los repos públicos se leen sin conectar nada.</p>}
    {data.configured && <a className="button" href="/v1/github/install">{data.installations.length ? 'Dar acceso a otros repos' : 'Dar acceso a repos privados'}</a>}
    {error && <p role="alert">{error}</p>}
  </section>
}
