import { Audit } from './Audit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { optionalRequest, post, sessionUserKey } from '../client'
import { LiveClaude, type ClaudeStatus } from '../live-claude'
import { ConnectionsPanel } from './ConnectionsPanel'
import type { useThemeSettings } from './use-theme-settings'
import { useState } from 'react'
import s from './Brisa.module.css'
import { AccountData } from './AccountData'
import { Usage } from './Usage'
import { NotificationSettings } from './MissionNotifications'
import { MemoryReviewSettings } from './MemoryReview'
import type { ModelCatalog } from '../mission-types'
import { AvatarSettings } from './AvatarSettings'
import type { useProfileAvatar } from './use-profile-avatar'

export function Settings({ ownerAccess, signOut, canEraseIapData, models, theme, runner, avatar }: {
  ownerAccess?: boolean;
  signOut?: () => Promise<void>;
  canEraseIapData?: boolean;
  models?: ModelCatalog;
  theme: ReturnType<typeof useThemeSettings>;
  runner: boolean;
  avatar: ReturnType<typeof useProfileAvatar>;
}) {
  const cache = useQueryClient()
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
  return <div className={s.settingsCards}>
    <AvatarSettings avatar={avatar} />
    {runner && <section className="surface stack"><h3>Calidad</h3>
      <div className={s.settingsOptions} role="group" aria-label="Calidad">
        {([['rapida', 'Rápida'], ['equilibrada', 'Equilibrada'], ['maxima', 'Máxima']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={theme.quality === value} disabled={theme.loading || theme.qualityPending}
          onClick={() => void theme.changeQuality(value)}>{label}</button>)}
      </div>{theme.qualityError && <p role="alert">{theme.qualityError}</p>}</section>}
    <section className="surface stack"><h3>Modelo y proveedor</h3><div className="field"><span>Conexión para tareas nuevas</span>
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
      <p className="muted">Se aplica a las tareas nuevas. Nunca autoriza por sí solo publicar, enviar ni comprar.</p></section>
    <section className="surface stack"><h3>Apariencia</h3><div className="field"><span>Tema</span>
      <div className={s.settingsOptions} role="group" aria-label="Tema">
        {(['system', 'light', 'dark'] as const).map((value, index) => <button className="button secondary" key={value} type="button"
          aria-pressed={theme.choice === value} disabled={theme.pending || theme.loading || theme.unavailable} onClick={() => void theme.change(value)}>
          {['Sistema', 'Claro', 'Oscuro'][index]}</button>)}
      </div></div>
      <p className="muted">Sistema sigue el aspecto de tu dispositivo. La elección se guarda en tu cuenta.</p>
      {theme.pending && <p role="status">Guardando el tema…</p>}{theme.error && <p role="alert">{theme.error}</p>}
      {theme.unavailable && <div role="alert"><p>No he podido leer tu preferencia.</p><button className="button" onClick={theme.retry}>Reintentar</button></div>}</section>
    <NotificationSettings />
    <section className="surface stack"><h3>Conexiones</h3><ConnectionsPanel ownerAccess={ownerAccess} />{showClaude && (
      claude.data ? <LiveClaude status={claude.data} setStatus={status => { cache.setQueryData(key, status); void cache.invalidateQueries({ queryKey: ['brisa', sessionUserKey(), 'models'] }) }} post={post} />
        : claude.error ? <div role="alert"><p>No he podido leer la conexión.</p><button className="button" onClick={() => void claude.refetch()}>Reintentar</button></div> : claude.isPending ? <p role="status">Leyendo tu conexión…</p> : null)}</section>
    {ownerAccess !== false && <details className="surface"><summary>Registro de auditoría</summary><Audit /></details>}
    {ownerAccess !== false && <MemoryReviewSettings />}
    <section className="surface stack"><h3>Tu cuenta</h3><p>Tu identidad está protegida al entrar. Las conversaciones y los resultados son solo tuyos.</p>
      {signOut && <button className="button" onClick={() => void signOut().catch(() => setLogoutError(true))}>Cerrar sesión</button>}
      {logoutError && <p role="alert">No se ha podido cerrar la sesión.</p>}</section>
    {signOut && <Usage />}
    {(signOut || canEraseIapData) && <AccountData dataOnly={!signOut} deleted={() => window.location.assign('/')} />}
  </div>
}
