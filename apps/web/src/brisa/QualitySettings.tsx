// P27 · Ajustes › Calidad (con `team.ui`): sustituye a «Calidad de las respuestas» y al modelo preferido. Nexo elige el
// modelo de cada parte del encargo; aquí solo se dice cuánto apretar. Ningún nombre de modelo fuera de Ver progreso › Equipo.
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request, sessionUserKey } from '../client'
import s from './Brisa.module.css'

export type TeamQuality = 'auto' | 'maxima' | 'ahorro'
const OPTIONS: [TeamQuality, string, string][] = [
  ['auto', 'Automática', 'Recomendada: cada parte del encargo con lo que mejor la hace.'],
  ['maxima', 'Máxima siempre', 'Lo más capaz en planificar, investigar, programar y revisar, aunque cueste más.'],
  ['ahorro', 'Ahorro', 'Más barato en el trabajo; la revisión final no se abarata.'],
]

export function QualitySettings() {
  const uid = sessionUserKey(), cache = useQueryClient(), key = ['brisa', uid, 'settings']
  const profile = useQuery({ queryKey: key, queryFn: ({ signal }) => request<{ teamQuality?: TeamQuality }>('me/settings', { signal }), gcTime: 0 })
  const [pending, setPending] = useState(false), [error, setError] = useState('')
  const current = profile.data?.teamQuality ?? 'auto'
  async function choose(teamQuality: TeamQuality) {
    setPending(true); setError('')
    try {
      const result = await request<{ teamQuality?: TeamQuality }>('me/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ teamQuality }) })
      if (sessionUserKey() === uid) cache.setQueryData(key, (previous: object | undefined) => ({ ...previous, ...result }))
    } catch { if (sessionUserKey() === uid) setError('No se ha guardado la calidad. Vuelve a intentarlo.') }
    finally { setPending(false) }
  }
  return <details className="surface stack"><summary>Calidad</summary>
    <div className={s.settingsOptions} role="group" aria-label="Calidad">
      {OPTIONS.map(([value, label]) => <button className="button secondary" type="button" key={value} aria-pressed={current === value}
        aria-describedby={'calidad-' + value} disabled={profile.isPending || pending} onClick={() => void choose(value)}>{label}</button>)}
    </div>
    {OPTIONS.map(([value, , about]) => <p className="muted" id={'calidad-' + value} key={value} hidden={current !== value}>{about}</p>)}
    {error && <p role="alert">{error}</p>}
    <p className="muted">Se aplica a las tareas nuevas. En Ver progreso › Equipo ves qué hizo cada parte y cuánto costó.</p>
  </details>
}
