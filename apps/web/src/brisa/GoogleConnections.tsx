import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { optionalRequest, sessionUserKey } from '../client'

type GoogleProvider = 'gmail' | 'google_calendar'
type Connection = {
  provider: string; displayName: string; configured: boolean;
  status: 'connected' | 'disconnected' | 'error'; accountLabel?: string;
}

export function GoogleConnections() {
  const catalog = useQuery({ queryKey: ['brisa', sessionUserKey(), 'connections'],
    queryFn: async ({ signal }) => await optionalRequest<{ connections: Connection[] }>('connections', { signal }) ?? null })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function change(provider: GoogleProvider, disconnect: boolean) {
    setBusy(true); setMessage('')
    try {
      const response = await optionalRequest<{ mode: 'live' | 'double'; authUrl: string }>(
        'connections/' + provider + (disconnect ? '' : '/start'), disconnect
          ? { method: 'DELETE' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      if (!response || disconnect) { await catalog.refetch(); return }
      const url = new URL(response.authUrl, window.location.origin)
      if (url.username || url.password || !(response.mode === 'double'
        ? url.origin === window.location.origin && url.pathname === '/v1/connections/' + provider + '/callback'
        : url.origin === 'https://accounts.google.com')) throw new Error('URL de autorización inesperada.')
      window.location.assign(url)
    } catch { setMessage('No he podido cambiar esta conexión. Inténtalo de nuevo.') }
    finally { setBusy(false) }
  }
  return <>
    {catalog.data === null && <div className="surface stack"><strong>Google</strong><p className="muted">Disponible pronto</p></div>}
    {catalog.data?.connections.filter((item): item is Connection & { provider: GoogleProvider } =>
      item.provider === 'gmail' || item.provider === 'google_calendar').map(item =>
      <div className="surface stack" key={item.provider}><strong>{item.displayName}</strong>
        {item.status === 'connected' && <p>Conectado{item.accountLabel ? ' · ' + item.accountLabel : ''}</p>}
        {!item.configured && item.status !== 'connected' ? <p className="muted">Disponible pronto</p> :
        <button type="button" className={item.status === 'connected' ? 'button secondary' : 'button primary'} disabled={busy}
          onClick={() => void change(item.provider, item.status === 'connected')}>
          {item.status === 'connected' ? 'Desconectar ' + item.displayName : 'Conectar con Google'}
        </button>}
      </div>)}
    {(message || catalog.isError) && <p role="status">{message || 'No he podido consultar las conexiones de Google.'}</p>}
  </>
}
