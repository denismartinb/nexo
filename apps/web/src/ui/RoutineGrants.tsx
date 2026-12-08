// P18 · Qué conexiones puede leer la rutina cuando corre sola. Solo lectura: enviar, publicar o borrar siguen pidiendo OK.
// P20 · Y si puede abrir una web con tu sesión guardada (solo leer) y entrar con tu contraseña guardada si la sesión caducó.
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, sessionUserKey } from '../client'
import type { RoutineGrant } from '../live-automations'

type Connection = { provider: RoutineGrant; displayName: string; status: 'connected' | 'disconnected' | 'error' }
export const grantsCopy = {
  legend: 'Puede leer sin preguntarte',
  help: 'Cuando la rutina corre sola solo lee de lo que marques. Nunca envía, publica ni borra por su cuenta.',
  browser: 'Una web con tu sesión guardada',
  browserHelp: 'Usa la sesión con la que entraste en el navegador de Nexo. Solo mira: no rellena formularios ni compra.',
  url: 'Web que abre',
  login: 'Si la sesión caducó, entrar con la contraseña guardada de esa web',
}

export function RoutineGrants({ value, change, browserUrl, changeUrl }: { value: RoutineGrant[]; change: (next: RoutineGrant[]) => void
  browserUrl?: string; changeUrl?: (next: string) => void }) {
  const catalog = useQuery({ queryKey: ['brisa', sessionUserKey(), 'connections'],
    queryFn: async ({ signal }) => await optionalRequest<{ connections: Connection[] }>('connections', { signal }) ?? null })
  const connected = catalog.data?.connections.filter(item => item.status === 'connected') ?? []
  const toggle = (grant: RoutineGrant, on: boolean) => change(on ? [...value, grant]
    : value.filter(item => item !== grant && !(grant === 'browser' && item === 'login')))
  if (!connected.length && !changeUrl) return null
  return <fieldset><legend>{grantsCopy.legend}</legend>
    <small>{grantsCopy.help}</small>
    {connected.map(item => <label key={item.provider}>
      <input type="checkbox" checked={value.includes(item.provider)} onChange={event => toggle(item.provider, event.target.checked)} />
      {item.displayName}</label>)}
    {changeUrl && <>
      <label><input type="checkbox" checked={value.includes('browser')} onChange={event => toggle('browser', event.target.checked)} />{grantsCopy.browser}</label>
      {value.includes('browser') && <>
        <small>{grantsCopy.browserHelp}</small>
        <label>{grantsCopy.url}<input type="url" inputMode="url" required placeholder="https://" value={browserUrl ?? ''} onChange={event => changeUrl(event.target.value)} /></label>
        <label><input type="checkbox" checked={value.includes('login')} onChange={event => toggle('login', event.target.checked)} />{grantsCopy.login}</label>
      </>}
    </>}
  </fieldset>
}
