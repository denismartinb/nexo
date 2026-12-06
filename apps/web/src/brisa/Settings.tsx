import { Audit } from './Audit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { post, request, sessionUserKey } from '../client'
import { LiveClaude, type ClaudeStatus } from '../live-claude'
import { ConnectionsPanel } from './ConnectionsPanel'
import type { useThemeSettings } from './use-theme-settings'
import { useId, useState } from 'react'
import { AccountData } from './AccountData'
import { Usage } from './Usage'
import { NotificationSettings } from './MissionNotifications'
import { MemoryReviewSettings } from './MemoryReview'

export function Settings({ ownerAccess, signOut, quality, onQuality, provider, onProvider, hasPersonal, theme }: {
  ownerAccess?: boolean; quality: string; onQuality: (value: string) => void;
  signOut?: () => Promise<void>;
  provider: string; onProvider: (value: string) => void; hasPersonal: boolean;
  theme: ReturnType<typeof useThemeSettings>;
}) {
  const cache = useQueryClient()
  const themeId = useId()
  const [logoutError, setLogoutError] = useState(false)
  const key = ['brisa', sessionUserKey(), 'claude']
  const claude = useQuery({ queryKey: key, enabled: !signOut, queryFn: ({ signal }) => request<ClaudeStatus>('claude', { signal }), refetchInterval: 5000, gcTime: 0 })
  return <div className="stack">
    <section className="surface stack"><h3>Tu cuenta</h3><p>Tu identidad está protegida al entrar. Las conversaciones y los resultados son solo tuyos.</p>
      {signOut && <button className="button" onClick={() => void signOut().catch(() => setLogoutError(true))}>Cerrar sesión</button>}
      {logoutError && <p role="alert">No se ha podido cerrar la sesión.</p>}</section>
    {signOut && <><Usage /><AccountData deleted={() => window.location.assign('/')} /></>}
    {ownerAccess !== false && <Audit />}
    <section className="surface stack"><h3>Apariencia</h3><div className="field"><label htmlFor={themeId}>Tema</label><select id={themeId} value={theme.choice} disabled={theme.pending || theme.loading || theme.unavailable} onChange={event => void theme.change(event.target.value as typeof theme.choice)}>
      <option value="system">Sistema</option><option value="light">Claro</option><option value="dark">Oscuro</option></select></div>
      <p className="muted">Sistema sigue el aspecto de tu dispositivo. La elección se guarda en tu cuenta.</p>
      {theme.pending && <p role="status">Guardando el tema…</p>}{theme.error && <p role="alert">{theme.error}</p>}
      {theme.unavailable && <div role="alert"><p>No he podido leer tu preferencia.</p><button className="button" onClick={theme.retry}>Reintentar</button></div>}</section>
    {!signOut && <><section className="surface stack"><h3>Cómo trabajo</h3><label className="field">Conexión para tareas nuevas<select value={provider} onChange={event => onProvider(event.target.value)}>
      <option value="automatic">Tu cuenta de Claude, si está conectada</option><option value="claude" disabled={!hasPersonal}>Tu cuenta de Claude</option><option value="project">Conexión de Nexo</option></select></label>
      {provider === 'project' && <label className="field">Calidad<select value={quality} onChange={event => onQuality(event.target.value)}><option value="fast">Rápida</option><option value="balanced">Equilibrada</option><option value="maximum">Máxima</option></select></label>}
      <p className="muted">Se aplica a las tareas nuevas. Nunca autoriza por sí solo publicar, enviar ni comprar.</p></section></>}
    <NotificationSettings />
    {ownerAccess !== false && <MemoryReviewSettings />}
    <section className="stack"><h3>Conexiones</h3><ConnectionsPanel ownerAccess={ownerAccess} />{!signOut && (ownerAccess === false ? <p>Vuelve a entrar con tu identidad para gestionar la conexión.</p> :
      claude.data ? <LiveClaude status={claude.data} setStatus={status => { cache.setQueryData(key, status); void cache.invalidateQueries({ queryKey: ['brisa', sessionUserKey(), 'models'] }) }} post={post} />
        : claude.error ? <div role="alert"><p>No he podido leer la conexión.</p><button className="button" onClick={() => void claude.refetch()}>Reintentar</button></div> : <p role="status">Leyendo tu conexión…</p>)}</section>
  </div>
}
