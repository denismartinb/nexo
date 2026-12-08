// P18 · Qué conexiones puede leer la rutina cuando corre sola. Solo lectura: enviar, publicar o borrar siguen pidiendo OK.
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, sessionUserKey } from '../client'
import type { RoutineGrant } from '../live-automations'

type Connection = { provider: RoutineGrant; displayName: string; status: 'connected' | 'disconnected' | 'error' }
export const grantsCopy = {
  legend: 'Puede leer sin preguntarte',
  help: 'Cuando la rutina corre sola solo lee de lo que marques. Nunca envía, publica ni borra por su cuenta.',
}

export function RoutineGrants({ value, change }: { value: RoutineGrant[]; change: (next: RoutineGrant[]) => void }) {
  const catalog = useQuery({ queryKey: ['brisa', sessionUserKey(), 'connections'],
    queryFn: async ({ signal }) => await optionalRequest<{ connections: Connection[] }>('connections', { signal }) ?? null })
  const connected = catalog.data?.connections.filter(item => item.status === 'connected') ?? []
  if (!connected.length) return null
  return <fieldset><legend>{grantsCopy.legend}</legend>
    <small>{grantsCopy.help}</small>
    {connected.map(item => <label key={item.provider}>
      <input type="checkbox" checked={value.includes(item.provider)}
        onChange={event => change(event.target.checked ? [...value, item.provider] : value.filter(grant => grant !== item.provider))} />
      {item.displayName}</label>)}
  </fieldset>
}
