import { useQuery, useQueryClient } from '@tanstack/react-query'
import { post, request, sessionUserKey } from '../client'
import { LiveClaude, type ClaudeStatus } from '../live-claude'
import type { useThemeSettings } from './use-theme-settings'
import s from './Brisa.module.css'
import { AccountSections } from './AccountSections'
import { GoogleConnections } from './GoogleConnections'
import { NotificationSettings } from './MissionNotifications'

export function Settings({ ownerAccess, quality, onQuality, provider, onProvider, hasPersonal, theme }: {
  ownerAccess?: boolean; quality: string; onQuality: (value: string) => void;
  provider: string; onProvider: (value: string) => void; hasPersonal: boolean;
  theme: ReturnType<typeof useThemeSettings>;
}) {
  const cache = useQueryClient()
  const key = ['brisa', sessionUserKey(), 'claude']
  const claude = useQuery({ queryKey: key, queryFn: ({ signal }) => request<ClaudeStatus>('claude', { signal }), refetchInterval: 5000, gcTime: 0 })
  return <div className={s.settingsCards}>
    <section className="surface stack"><h3>Modelo y proveedor</h3><div className="field"><span>Conexión para tareas nuevas</span>
      <div className={s.settingsOptions} role="group" aria-label="Conexión para tareas nuevas">
        {([['automatic', 'Automática'], ['project', 'Vertex'], ['claude', 'Suscripción Claude']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={provider === value} disabled={value === 'claude' && !hasPersonal}
          onClick={() => onProvider(value)}>{label}</button>)}
      </div></div>
      {provider === 'project' && <div className="field"><span>Calidad</span><div className={s.settingsOptions} role="group" aria-label="Calidad">
        {([['fast', 'Rápida'], ['balanced', 'Equilibrada'], ['maximum', 'Máxima']] as const).map(([value, label]) => <button
          className="button secondary" type="button" key={value} aria-pressed={quality === value} onClick={() => onQuality(value)}>{label}</button>)}
      </div></div>}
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
