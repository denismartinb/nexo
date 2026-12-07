import { useQueryClient } from '@tanstack/react-query'
import { lazy,Suspense,useEffect,useState } from 'react'
import { ownerAccessEvent,request,sessionUserKey,userChangedEvent } from './client'
import { Brisa } from './brisa/Brisa'
import { Login, Onboarding, type Profile } from './product-access'
import { AccountData } from './brisa/AccountData'
const ArtifactRoute=lazy(()=>import('./artifact/ArtifactRoute').then(module=>({default:module.ArtifactRoute})))

export function Connected() {
  const client = useQueryClient()
  const [ownerAccess, setOwnerAccess] = useState<boolean>()
  const [identity, setIdentity] = useState(false)
  const [canEraseIapData, setCanEraseIapData] = useState(false)
  const [profile, setProfile] = useState<Profile>()
  const [clientId, setClientId] = useState('')
  const [mode, setMode] = useState<'loading' | 'unavailable' | 'live' | 'login' | 'deleting'>('loading')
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
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void (async () => {
      try {
        const result = await request<{ service: string; ownerAccess?: boolean; identity?: boolean; canEraseIapData?: boolean }>('health', { signal })
        const current = result.identity ? await request<Profile>('me', { signal }) : undefined
        if (controller.signal.aborted) return
        setOwnerAccess(result.ownerAccess); setIdentity(result.identity === true); setProfile(current)
        setCanEraseIapData(result.canEraseIapData === true)
        setMode(result.service === 'nexo' ? 'live' : 'unavailable')
      } catch {
        if (controller.signal.aborted) return
        try {
          const response = await fetch('/auth/config', { signal, cache: 'no-store' })
          if (response.ok) {
            const config = await response.json()
            if (!controller.signal.aborted && typeof config.googleClientId === 'string') {
              const data = await fetch('/v1/me/account-status', { signal, cache: 'no-store' })
              if (controller.signal.aborted) return
              setClientId(config.googleClientId)
              setMode(data.ok && (await data.json()).deleting === true ? 'deleting' : 'login'); return
            }
          }
        } catch {}
        if (!controller.signal.aborted) setMode('unavailable')
      }
    })()
    return () => controller.abort()
  }, [mode])
  if (mode === 'loading') return <div className="content" role="status">Abriendo Nexo…</div>
  if (mode === 'login') return <Login clientId={clientId} reconnect={() => setMode('loading')} />
  if (mode === 'deleting') return <main className="content"><AccountData retryOnly deleted={() => window.location.assign('/')} /></main>
  if (mode === 'unavailable') return <main className="content"><section className="surface stack" role="alert">
    <h1>No podemos conectar con Nexo</h1><p>Comprueba tu conexión y vuelve a intentarlo. No se ha enviado ningún encargo.</p>
    <button className="button primary" onClick={() => setMode('loading')}>Reintentar conexión</button>
  </section></main>
  if (profile && !profile.onboarded) return <Onboarding profile={profile} done={() => setProfile({ ...profile, onboarded: true })} />
  const artifact=/^\/(?:artifact|a)\/([\w-]+)$/.exec(window.location.pathname)
  if(artifact)return <Suspense fallback={<p role="status">Abriendo el archivo…</p>}><ArtifactRoute id={artifact[1]}/></Suspense>
  return <Brisa key={sessionUserKey()} sessionExpired={sessionExpired} ownerAccess={ownerAccess} canEraseIapData={canEraseIapData} signOut={identity ? async () => {
    const response = await fetch('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    if (!response.ok) throw new Error('No se ha podido cerrar la sesión.')
    client.clear(); setMode('loading')
  } : undefined} />
}
