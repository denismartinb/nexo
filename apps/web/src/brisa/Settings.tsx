import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { post, request, sessionUserKey } from '../client'
import { LiveClaude, type ClaudeStatus } from '../live-claude'
import type { useThemeSettings } from './use-theme-settings'
import type { ModelCatalog } from '../mission-types'
import s from './Brisa.module.css'
import { AccountSections } from './AccountSections'
import { GoogleConnections } from './GoogleConnections'
import { NotificationSettings } from './MissionNotifications'

type ModelPreference = { provider: 'vertex' | 'claude'; vertexModel: string }

export function Settings({ ownerAccess, models, theme }: {
  ownerAccess?: boolean; models?: ModelCatalog;
  theme: ReturnType<typeof useThemeSettings>;
}) {
  const cache = useQueryClient()
  const key = ['brisa', sessionUserKey(), 'claude']
  const claude = useQuery({ queryKey: key, queryFn: ({ signal }) => request<ClaudeStatus>('claude', { signal }), refetchInterval: 5000, gcTime: 0 })
  const modelKey = ['brisa', sessionUserKey(), 'model-preference']
  const model = useQuery({ queryKey: modelKey, queryFn: ({ signal }) => request<ModelPreference>('me/model', { signal }), gcTime: 0 })
  const saveModel = useMutation({
    mutationFn: (value: ModelPreference) => request<ModelPreference>('me/model', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    }),
    onSuccess: result => { cache.setQueryData(modelKey, result) },
  })
  const preference = model.data
  const vertex = models?.models.filter(model => model.provider === 'vertex' && model.available) ?? []
  const current = models?.models.find(model => model.id === preference?.vertexModel)
  const suggested = vertex.find(model => model.id === models?.default) ?? vertex[0]
  const hasPersonal = ownerAccess !== false && !!models?.models.some(model => model.provider === 'claude' && model.available)
  return <div className={s.settingsCards}>
    <section className="surface stack"><h3>Modelo y proveedor</h3><div className="field"><span>Conexión para tareas nuevas</span>
      <div className={s.settingsOptions} role="group" aria-label="Conexión para tareas nuevas">
        {([['vertex', 'Vertex'], ['claude', 'Suscripción Claude']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={preference?.provider === value}
          disabled={!preference || saveModel.isPending || (value === 'claude' ? !hasPersonal : !suggested)}
          onClick={() => preference && preference.provider !== value && saveModel.mutate({ provider: value,
            vertexModel: value === 'vertex' && !current?.available ? suggested!.id : preference.vertexModel })}>{label}</button>)}
      </div></div>
      {preference?.provider === 'vertex' && <details className={s.modelOptions}>
        <summary>Modelo Vertex · {current?.label ?? preference.vertexModel}</summary>
        <fieldset disabled={saveModel.isPending}><legend>Modelos Vertex disponibles</legend>
          {vertex.map(option => <label key={option.id}><input type="radio" name="vertex-model" value={option.id}
            checked={option.id === preference.vertexModel} onChange={() => saveModel.mutate({ ...preference, vertexModel: option.id })} />{option.label}</label>)}
          {!vertex.length && <p>No hay modelos disponibles ahora mismo.</p>}
        </fieldset>
      </details>}
      {preference?.provider === 'vertex' && current && !current.available && <p className="muted">El modelo guardado no está disponible. Elige otro para continuar.</p>}
      {!hasPersonal && <p className="muted">Conecta tu cuenta de Claude para usar la suscripción.</p>}
      {model.isError && <p role="alert">No he podido leer tu modelo. <button className="button secondary" onClick={() => void model.refetch()}>Reintentar</button></p>}
      {saveModel.isError && <p role="alert">No he podido guardar tu elección. Inténtalo de nuevo.</p>}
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
    <section className="surface stack"><h3>Conexiones</h3>{ownerAccess === false ? <p>Vuelve a entrar con tu identidad para gestionar la conexión.</p> :
      claude.data ? <LiveClaude status={claude.data} setStatus={status => { cache.setQueryData(key, status); void cache.invalidateQueries({ queryKey: ['brisa', sessionUserKey(), 'models'] }) }} post={post} />
        : claude.error ? <div role="alert"><p>No he podido leer la conexión.</p><button className="button" onClick={() => void claude.refetch()}>Reintentar</button></div> : <p role="status">Leyendo tu conexión…</p>}
      {ownerAccess !== false && <GoogleConnections />}
    </section>
    <section className="surface stack"><h3>Tu cuenta</h3><p>Tu identidad está protegida al entrar. Las conversaciones y los resultados son solo tuyos.</p></section>
    <AccountSections />
  </div>
}
