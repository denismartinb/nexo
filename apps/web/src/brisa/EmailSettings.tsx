// P16 · Emails de Nexo a ti mismo: adónde llegan, por dónde salen y darse de baja o volver.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { optionalRequest, request, sessionUserKey } from '../client'

type EmailState = { mode: 'off' | 'shadow' | 'on'; address: string | null; subscribed: boolean; transport: 'nexo' | 'gmail' | string | null }

export function EmailSettings() {
  const key = ['brisa', sessionUserKey(), 'self-email']
  const cache = useQueryClient()
  const state = useQuery({ queryKey: key, queryFn: async ({ signal }) => (await optionalRequest<EmailState>('me/email', { signal })) ?? null })
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const data = state.data
  if (!data || data.mode === 'off') return null
  async function change(subscribed: boolean) {
    setBusy(true); setError('')
    try {
      const next = await request<{ subscribed: boolean }>('me/email', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscribed }) })
      cache.setQueryData(key, { ...data!, subscribed: next.subscribed })
    } catch { setError('No he podido guardar el cambio.') }
    finally { setBusy(false) }
  }
  const via = data.transport === 'nexo' ? 'Salen desde la dirección de Nexo.' : data.transport === 'gmail' ? 'Salen desde tu Gmail conectado, de ti para ti.'
    : 'Ahora no pueden salir: conecta Gmail en Conexiones.'
  return <section className="stack" aria-labelledby="self-email-title">
    <h3 id="self-email-title">Emails que me pides</h3>
    <p>{data.address ? <>Te llegan a <strong>{data.address}</strong>. Solo a ti y sin pedirte OK.</> : 'No tengo una dirección verificada tuya.'} {via}</p>
    <button className="button secondary" type="button" role="switch" aria-labelledby="self-email-title" aria-checked={data.subscribed} disabled={busy} onClick={() => void change(!data.subscribed)}>
      {data.subscribed ? 'Activados' : 'Desactivados'}</button>
    {error && <p role="alert">{error}</p>}
  </section>
}
