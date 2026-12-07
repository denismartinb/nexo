import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { del, post, request, sessionUserKey } from '../client'
import s from './ConnectionsPanel.module.css'

export type ConnectorCatalogItem = {
  provider: 'gmail' | 'google_calendar' | 'google_drive' | 'slack'
  displayName: string
  description: string
  status: 'connected' | 'disconnected' | 'error'
  configured: boolean
  mode: 'live' | 'double'
  accountLabel?: string
  connectedAt?: number
  grantedScopes: { scope: string; label: string }[]
  permissions: {
    read: string[]
    approvalRequired: string[]
  }
}

export function ConnectionsPanel({ ownerAccess }: { ownerAccess?: boolean }) {
  const cache = useQueryClient()
  const [params] = useSearchParams()
  const [busyProvider, setBusyProvider] = useState<string | null>(null)
  const [error, setError] = useState('')
  const queryKey = ['brisa', sessionUserKey(), 'connections']

  const query = useQuery({
    queryKey,
    enabled: ownerAccess !== false,
    queryFn: ({ signal }) => request<{ connections: ConnectorCatalogItem[] }>('connections', { signal }),
    gcTime: 0,
  })

  const callbackProvider = params.get('conexion')
  const callbackState = params.get('estado')

  async function connect(provider: ConnectorCatalogItem['provider']) {
    setError('')
    setBusyProvider(provider)
    try {
      const started = await post<{ authUrl: string }>(`connections/${provider}/start`, {})
      window.location.assign(started.authUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar la conexión.')
      setBusyProvider(null)
    }
  }

  async function disconnect(provider: ConnectorCatalogItem['provider']) {
    setError('')
    setBusyProvider(provider)
    try {
      await del(`connections/${provider}`)
      await cache.invalidateQueries({ queryKey })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo desconectar.')
    } finally {
      setBusyProvider(null)
    }
  }

  if (ownerAccess === false) return null
  if (query.isPending) return <p role="status">Leyendo tus conexiones…</p>
  if (query.error) {
    return (
      <div role="alert" className="stack">
        <p>No he podido cargar tus conexiones.</p>
        <button className="button" onClick={() => void query.refetch()}>Reintentar</button>
      </div>
    )
  }

  const items = query.data?.connections ?? []

  return (
    <div className={s.list} aria-label="Herramientas conectadas">
      {callbackProvider && callbackState === 'conectado' && (
        <p className={s.banner} role="status">Conexión actualizada correctamente.</p>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
      {items.map(item => {
        const connected = item.status === 'connected'
        const google = item.provider.startsWith('google_') || item.provider === 'gmail'
        const busy = busyProvider === item.provider
        const badgeClass = connected ? s.connected : item.configured ? s.disconnected : s.unconfigured
        const badgeLabel = connected ? 'Conectado' : item.configured ? 'Sin conectar' : 'Disponible pronto'
        return (
          <article key={item.provider} className={s.card} data-connector={item.provider}>
            <div className={s.head}>
              <div className={s.titleGroup}>
                <h4 className={s.title}>{item.displayName}</h4>
                {connected && item.accountLabel && <span className={s.account}>{item.accountLabel}</span>}
              </div>
              <span className={`${s.badge} ${badgeClass}`}>{badgeLabel}</span>
            </div>
            <p className={s.description}>{item.description}</p>
            {connected && item.grantedScopes.length > 0 && (
              <ul className={s.scopes} aria-label={`Permisos concedidos a ${item.displayName}`}>
                <li className={s.scopeHeading}>Permisos concedidos</li>
                {item.grantedScopes.map(scope => <li key={scope.scope}>{scope.label}</li>)}
              </ul>
            )}
            <div className={s.permissions}>
              {item.permissions.read.length > 0 && (
                <span>Directo: {item.permissions.read.join(', ')}.</span>
              )}
              {item.permissions.approvalRequired.length > 0 && (
                <span>Siempre pide tu OK: {item.permissions.approvalRequired.join(', ')}.</span>
              )}
            </div>
            <div className={s.actions}>
              {connected ? (
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => void disconnect(item.provider)}
                >
                  {busy ? 'Desconectando…' : 'Desconectar'}
                </button>
              ) : item.configured ? (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={() => void connect(item.provider)}
                >
                  {busy ? 'Conectando…' : google ? 'Conectar con Google' : 'Conectar'}
                </button>
              ) : null}
            </div>
          </article>
        )
      })}
    </div>
  )
}
