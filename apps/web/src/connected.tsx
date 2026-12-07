import { useQueryClient } from '@tanstack/react-query'
import { useEffect,useState } from 'react'
import { ownerAccessEvent,request,userChangedEvent } from './client'
import { Brisa } from './brisa/Brisa'

export function Connected() {
  const client = useQueryClient()
  const [ownerAccess, setOwnerAccess] = useState<boolean>()
  const [mode, setMode] = useState<'loading' | 'unavailable' | 'live'>('loading')
  const [sessionExpired, setSessionExpired] = useState(false)
  useEffect(() => {
    const reconnect = () => { client.clear(); setSessionExpired(false); setMode('loading') }
    const expire = () => setSessionExpired(true)
    window.addEventListener(ownerAccessEvent, expire)
    window.addEventListener(userChangedEvent, reconnect)
    return () => {
      window.removeEventListener(ownerAccessEvent, expire)
      window.removeEventListener(userChangedEvent, reconnect)
    }
  }, [client])
  useEffect(() => {
    if (mode !== 'loading') return
    const controller = new AbortController()
    request<{ service: string; ownerAccess?: boolean }>('health', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(result => { setOwnerAccess(result.ownerAccess); setMode(result.service === 'nexo' ? 'live' : 'unavailable') })
      .catch(() => { if (!controller.signal.aborted) setMode('unavailable') })
    return () => controller.abort()
  }, [mode])
  if (mode === 'loading') return <div className="content" role="status">Abriendo Nexo…</div>
  if (mode === 'unavailable') return <main className="content"><section className="surface stack" role="alert">
    <h1>No podemos conectar con Nexo</h1><p>Comprueba tu conexión y vuelve a intentarlo. No se ha enviado ningún encargo.</p>
    <button className="button primary" onClick={() => setMode('loading')}>Reintentar conexión</button>
  </section></main>
  return <Brisa ownerAccess={ownerAccess} sessionExpired={sessionExpired} />
}
