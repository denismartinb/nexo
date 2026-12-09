import { Audit } from './Audit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { optionalRequest, post, sessionUserKey } from '../client'
import { LiveClaude, type ClaudeStatus } from '../live-claude'
import { ConnectionsPanel } from './ConnectionsPanel'
import type { useThemeSettings } from './use-theme-settings'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import s from './Brisa.module.css'
import { AccountData } from './AccountData'
import { Usage } from './Usage'
import { NotificationSettings } from './MissionNotifications'
import { MemoryReviewSettings } from './MemoryReview'
import type { ModelCatalog } from '../mission-types'
import type { useProfileAvatar } from './use-profile-avatar'
import { CredentialSettings } from './CredentialSettings'
import { EmailSettings } from './EmailSettings'
import { GitHubConnection } from './GitHubConnection'
import { clearOfflineData } from './offline-store'
import { QualitySettings } from './QualitySettings'
import { useFlagOn } from './use-flag'

export function Settings({ ownerAccess, signOut, canEraseIapData, models, theme, runner }: {
  ownerAccess?: boolean;
  signOut?: () => Promise<void>;
  canEraseIapData?: boolean;
  models?: ModelCatalog;
  theme: ReturnType<typeof useThemeSettings>;
  runner: boolean;
  avatar: ReturnType<typeof useProfileAvatar>;
}) {
  const cache = useQueryClient()
  const [params] = useSearchParams()
  const [logoutError, setLogoutError] = useState(false)
  const key = ['brisa', sessionUserKey(), 'claude']
  const showClaude = ownerAccess !== false && (!signOut || ownerAccess === true || runner)
  const claude = useQuery({ queryKey: key, enabled: showClaude, queryFn: async ({ signal }) => (await optionalRequest<ClaudeStatus>('claude', { signal })) ?? null, refetchInterval: 5000, gcTime: 0 })
  const nativeModels = useQuery({ queryKey: ['brisa', sessionUserKey(), 'models'], enabled: runner,
    queryFn: async ({ signal }) => (await optionalRequest<ModelCatalog>('models', { signal })) ?? null,
    staleTime: 60_000, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false })
  const catalog = runner ? nativeModels.data : models
  const vertexModels = catalog?.models.filter(model => model.provider === 'vertex' && model.available &&
    (!runner || /^claude-(?:haiku|sonnet|opus)-5-5$/.test(model.id))) ?? []
  const hasPersonal = !!catalog?.models.some(model => model.provider === 'claude' && model.available)
  // P27: con `team.ui`, «Calidad» sustituye a la calidad de antes y al modelo preferido; la conexión solo si hay suscripción.
  const teamUi = useFlagOn('team.ui', runner)
  return <div className={s.settingsCards}>
    {runner && teamUi && <QualitySettings />}
    {runner && teamUi && hasPersonal && <details className="surface stack"><summary>Conexión</summary>
      <div className={s.settingsOptions} role="group" aria-label="Conexión para tareas nuevas">
        {([['vertex', 'Nexo'], ['claude', 'Suscripción Claude']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={theme.provider === value}
          disabled={theme.loading || theme.modelPending} onClick={() => void theme.changeModel({ provider: value })}>{label}</button>)}
      </div>{theme.modelError && <p role="alert">{theme.modelError}</p>}</details>}
    {runner && !teamUi && <details className="surface stack"><summary>Calidad de las respuestas</summary>
      <div className={s.settingsOptions} role="group" aria-label="Calidad">
        {([['rapida', 'Rápida'], ['equilibrada', 'Equilibrada'], ['maxima', 'Máxima']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={theme.quality === value} disabled={theme.loading || theme.qualityPending}
          onClick={() => void theme.changeQuality(value)}>{label}</button>)}
      </div>{theme.qualityError && <p role="alert">{theme.qualityError}</p>}</details>}
    {!(runner && teamUi) && <details className="surface stack"><summary>Modelo y proveedor</summary><div className="field"><span>Conexión para tareas nuevas</span>
      <div className={s.settingsOptions} role="group" aria-label="Conexión para tareas nuevas">
        {([['vertex', 'Vertex'], ['claude', 'Suscripción Claude']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={theme.provider === value}
          disabled={theme.loading || theme.modelPending || value === 'claude' && !hasPersonal}
          onClick={() => void theme.changeModel({ provider: value })}>{label}</button>)}
      </div></div>
      {theme.provider === 'vertex' && <fieldset className="stack" disabled={theme.loading || theme.modelPending || theme.unavailable} aria-busy={runner && nativeModels.isFetching}>
        <legend>{runner ? 'Modelo preferido' : 'Modelo Vertex'}</legend>
        {runner && nativeModels.isPending ? <p role="status">Cargando los modelos disponibles…</p>
          : runner && nativeModels.isError ? <div role="alert"><p>No he podido cargar los modelos.</p><button className="button" type="button" onClick={() => void nativeModels.refetch()}>Reintentar modelos</button></div>
          : !vertexModels.length ? <div role="status"><p>No hay modelos Vertex compatibles disponibles.</p>{runner && <button className="button" type="button" onClick={() => void nativeModels.refetch()}>Actualizar modelos</button>}</div> : null}
        {vertexModels.map(model => <label className="inline" key={model.id}><input type="radio" name="vertex-model"
          checked={model.id === (theme.vertexModel ?? 'claude-opus-5-5')} onChange={() => void theme.changeModel({ vertexModel: model.id })} /> {model.label}{!theme.vertexModel && model.id === 'claude-opus-5-5' && <span className="muted"> · Predeterminado</span>}</label>)}
        {runner && <p className="muted">La calidad elegida para las próximas tareas tiene prioridad sobre el modelo preferido.</p>}
      </fieldset>}
      {theme.modelError && <p role="alert">{theme.modelError}</p>}
      <p className="muted">Se aplica a las tareas nuevas. Nunca autoriza por sí solo publicar, enviar ni comprar.</p></details>}
    <details className="surface"><summary>Notificaciones</summary><NotificationSettings />{runner && <EmailSettings />}</details>
    {runner && <CredentialSettings />}
    <details className="surface stack" open={params.has('conexion') || undefined}><summary>Conexiones</summary><ConnectionsPanel ownerAccess={ownerAccess} /><GitHubConnection />{showClaude && (
      claude.data ? <LiveClaude status={claude.data} setStatus={status => { cache.setQueryData(key, status); void cache.invalidateQueries({ queryKey: ['brisa', sessionUserKey(), 'models'] }) }} post={post} />
        : claude.error ? <div role="alert"><p>No he podido leer la conexión.</p><button className="button" onClick={() => void claude.refetch()}>Reintentar</button></div> : claude.isPending ? <p role="status">Leyendo tu conexión…</p> : null)}</details>
    {ownerAccess !== false && <details className="surface"><summary>Registro de auditoría</summary><Audit /></details>}
    {ownerAccess !== false && <details className="surface"><summary>Permisos y memoria</summary><MemoryReviewSettings /></details>}
    <details className="surface stack"><summary>Privacidad y cuenta</summary><p>Idioma: Español</p><p>Tu identidad está protegida al entrar. Las conversaciones y los resultados son solo tuyos.</p>
      {signOut && <button className="button" onClick={() => void clearOfflineData(sessionUserKey()).then(signOut).catch(() => setLogoutError(true))}>Cerrar sesión</button>}
      {logoutError && <p role="alert">No se ha podido cerrar la sesión.</p>}</details>
    {signOut && <details className="surface"><summary>Gasto y uso</summary><Usage /></details>}
    {(signOut || canEraseIapData) && <AccountData dataOnly={!signOut} deleted={() => void clearOfflineData(sessionUserKey()).finally(() => window.location.assign('/'))} />}
  </div>
}
