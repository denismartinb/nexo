import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { post } from './client'

type Google = { accounts: { id: {
  initialize(options: { client_id: string; callback: (response: { credential: string }) => void }): void
  renderButton(parent: HTMLElement, options: { theme: 'outline'; size: 'large'; text: 'continue_with'; locale: 'es' }): void
} } }
type GoogleWindow = Window & { google?: Google }
let googleScript: Promise<Google> | undefined

function loadGoogle() {
  return googleScript ??= new Promise<Google>((resolve, reject) => {
    const existing = (window as GoogleWindow).google
    if (existing) { resolve(existing); return }
    const script = document.createElement('script')
    script.src = 'https://accounts.google.com/gsi/client'
    script.async = true
    script.onload = () => {
      const google = (window as GoogleWindow).google
      if (google) resolve(google)
      else reject(new Error())
    }
    script.onerror = () => { script.remove(); reject(new Error()) }
    document.head.append(script)
  }).catch(error => { googleScript = undefined; throw error })
}

export function Login({ clientId, reconnect }: { clientId: string; reconnect: () => void }) {
  const button = useRef<HTMLDivElement>(null)
  const credential = useRef('')
  const locked = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const [invite, setInvite] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = useRef<(code?: string) => Promise<void>>(async () => {})
  submit.current = async code => {
    if (locked.current || !credential.current) return
    locked.current = true; setBusy(true); setError('')
    try {
      const response = await fetch('/auth/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: credential.current, ...(code ? { invite: code } : {}) }) })
      const data = await response.json()
      if (data.waitlisted === true) { setWaiting(true); if (code) setError(data.error); return }
      if (!response.ok) {
        credential.current = ''
        setWaiting(false)
        throw new Error(data.error)
      }
      credential.current = ''
      reconnect()
    } catch (reason) { setError(reason instanceof Error && reason.message ? reason.message : 'No he podido iniciar sesión.') }
    finally { locked.current = false; setBusy(false) }
  }
  useEffect(() => {
    let active = true
    void loadGoogle().then(google => {
      if (!active || !button.current) return
      google.accounts.id.initialize({ client_id: clientId, callback: response => {
        if (!active) return
        credential.current = response.credential
        void submit.current()
      } })
      google.accounts.id.renderButton(button.current, { theme: 'outline', size: 'large', text: 'continue_with', locale: 'es' })
    }).catch(() => { if (active) setError('No se ha podido cargar el acceso con Google. Recarga para volver a intentarlo.') })
    return () => { active = false }
  }, [clientId])
  return <main className="content"><section className="surface stack">
    <p className="muted">Nexo · Beta</p>
    <h1>{waiting ? 'Estás en la lista de espera' : 'Entra en Nexo'}</h1>
    <p>{waiting ? 'Si tienes un código de invitación, puedes entrar ahora.' : 'Usa tu cuenta de Google para empezar.'}</p>
    <div ref={button} hidden={waiting || busy} />
    {waiting && <form className="stack" onSubmit={event => { event.preventDefault(); void submit.current(invite) }}>
      <label className="field">Código de invitación<input value={invite} onChange={event => setInvite(event.target.value)} required maxLength={128} autoComplete="off" /></label>
      <div className="inline"><button className="button primary" disabled={busy}>Usar código</button>
        <button type="button" className="button" disabled={busy} onClick={() => { credential.current = ''; setInvite(''); setError(''); setWaiting(false) }}>Cambiar de cuenta</button></div>
    </form>}
    {busy && <p role="status">Comprobando acceso…</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </section></main>
}

export type Profile = { name: string; timezone?: string; onboarded: boolean }
const examples = ['Compara tres opciones de alojamiento para un fin de semana',
  'Organiza mis notas en un plan de trabajo semanal', 'Prepara una página para presentar mi proyecto']

export function Onboarding({ profile, done }: { profile: Profile; done: () => void }) {
  const [step, setStep] = useState(1)
  const [name, setName] = useState(profile.name)
  const [timezone, setTimezone] = useState(profile.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC')
  const [goal, setGoal] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  async function createFirst() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const mission = await post<{ id: string }>('missions', { goal }, { 'Idempotency-Key': 'onboarding-first-mission' })
      await post('me/onboarding', { name, timezone })
      navigate('/chat?m=' + mission.id, { replace: true })
      done()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No he podido iniciar el encargo.') }
    finally { setBusy(false) }
  }
  return <main className="content"><section className="surface stack">
    <p className="muted">Primeros pasos · {step} de 3</p>
    {step === 1 ? <form className="stack" onSubmit={event => { event.preventDefault(); if (name.trim()) setStep(2) }}>
      <h1>¿Cómo quieres que te llame?</h1>
      <label className="field">Nombre<input value={name} onChange={event => setName(event.target.value)} autoComplete="given-name" required maxLength={100} /></label>
      <label className="field">Zona horaria<input value={timezone} onChange={event => setTimezone(event.target.value)} onBlur={event => {
        try { Intl.DateTimeFormat('es', { timeZone: timezone }); event.target.setCustomValidity('') }
        catch { event.target.setCustomValidity('Escribe una zona horaria válida, como Europe/Madrid.') }
      }} onInput={event => event.currentTarget.setCustomValidity('')} required maxLength={100} /></label>
      <div><button className="button primary">Continuar</button></div>
    </form> : step === 2 ? <>
      <h1>Conectar Google</h1>
      <p>Ya has entrado con Google. Nexo no tiene acceso a tu correo ni a tus archivos. Puedes empezar sin conectarlos.</p>
      <div className="inline"><button className="button" onClick={() => setStep(1)}>Atrás</button>
        <button className="button primary" onClick={() => setStep(3)}>Saltar por ahora</button></div>
    </> : <form className="stack" onSubmit={event => { event.preventDefault(); if (goal.trim()) void createFirst() }}>
      <h1>¿Qué quieres conseguir?</h1>
      <label className="field">Tu primer encargo<textarea value={goal} onChange={event => setGoal(event.target.value)} required maxLength={2000} /></label>
      <div className="stack" role="group" aria-label="Ejemplos de encargos">{examples.map(example =>
        <button className="button" type="button" key={example} onClick={() => setGoal(example)}>{example}</button>)}</div>
      <div className="inline"><button className="button" type="button" disabled={busy} onClick={() => setStep(2)}>Atrás</button>
        <button className="button primary" disabled={busy}>{busy ? 'Iniciando…' : 'Empezar'}</button></div>
      {error && <p className="notice error" role="alert">{error}</p>}
    </form>}
  </section></main>
}
