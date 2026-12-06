import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import type { Mission } from '../mission-types'
import { copy } from '../copy/es'
import { Hero, type HeroWord } from '../ui/Hero'
import { ParticleOrb, type ParticleZState } from '../ui/ParticleZ'
import { Composer } from '../ui/Composer'
import { DaySection } from '../ui/DaySection'
import { Thread } from '../ui/Thread'
import { CanvasPanel } from '../ui/CanvasPanel'
import type { ResultKind } from '../ui/MissionBlock'
import { useBrisaData } from './use-brisa-data'
import { useBrisaActions } from './use-brisa-actions'
import { useVisualViewport } from './use-visual-viewport'
import { preference, savePreference } from './preferences'
import { MissionChats, missionStatus } from './MissionChats'
import { useThemeSettings } from './use-theme-settings'
import s from './Brisa.module.css'

const ResultCanvas = lazy(() => import('./ResultCanvas').then(module => ({ default: module.ResultCanvas })))
const Settings = lazy(() => import('./Settings').then(module => ({ default: module.Settings })))
const validId = (value?: string | null) => value && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : undefined

export function Brisa({ ownerAccess }: { ownerAccess?: boolean }) {
  const theme = useThemeSettings()
  useVisualViewport()
  const location = useLocation(), navigate = useNavigate()
  const [params] = useSearchParams()
  const chat = location.pathname === '/chat'
  const canvasParts = params.get('lienzo')?.split(':')
  const requestedCanvas = validId(canvasParts?.[1] ?? canvasParts?.[0])
  const selected = validId(params.get('m')) ?? requestedCanvas
  const canvasId = requestedCanvas === selected ? requestedCanvas : undefined
  const selection = canvasParts?.[0]
  const canvasKind: ResultKind = selection === 'web' || selection === 'browser' ? selection
    : selection?.startsWith('artifact/') && /^[a-zA-Z0-9_-]{1,128}$/.test(selection.slice(9)) ? `artifact/${selection.slice(9)}` : 'document'
  const settings = params.has('ajustes')
  const hasPanel = settings || !!canvasId
  const canvasAnchor = useRef<HTMLDivElement>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [browserTask, setBrowserTask] = useState(false)
  const draftKey = chat && selected ? selected : 'new'
  const draft = drafts[draftKey] ?? ''
  const setDraft = (change: string | ((current: string) => string)) => setDrafts(current => ({ ...current, [draftKey]: typeof change === 'function' ? change(current[draftKey] ?? '') : change }))
  const [word, setWord] = useState<HeroWord>(() => preference('word', ['HAZLO', 'HECHO', 'LISTO'], 'HAZLO'))
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }))
  const [online, setOnline] = useState(navigator.onLine), [listening, setListening] = useState(false)
  const [typingSignal, setTypingSignal] = useState(0), [burstSignal, setBurstSignal] = useState(0)
  const listeningTimer = useRef<number | undefined>(undefined)
  const data = useBrisaData(selected)
  const { missions, working, activeMission } = data
  const actions = useBrisaActions({ missions, draft, setDraft, quality: theme.qualityIsServerSetting ? undefined : theme.quality,
    legacyBrowserTask: browserTask && !theme.qualityIsServerSetting,
    refetchRoutines: data.refetchRoutines, refetchAgenda: data.refetchAgenda, activeId: chat ? selected : undefined,
    onSent: () => { if (!chat) setBrowserTask(false); setBurstSignal(value => value + 1) }, openChat })
  const pending = data.pending + (data.agenda?.pendingEmail.length ?? 0)
  const state: ParticleZState = working ? 'work' : pending ? 'wait' : 'idle'
  const loading = data.loading || !!data.error && !missions.length
  const status = !online ? 'Sin conexión' : loading ? 'Abriendo tu día…' : listening ? 'Te escucho…' : working
    ? `Trabajando en ${working} ${working === 1 ? 'tarea' : 'tareas'}` : pending ? `Necesito tu OK en ${pending} ${pending === 1 ? 'cosa' : 'cosas'}` : 'Todo al día'
  const canvasMission = canvasId ? activeMission : undefined
  const missionState: ParticleZState = activeMission && ['queued', 'running'].includes(activeMission.state) ? 'work' : activeMission?.state === 'waiting' ? 'wait' : 'idle'
  const error = actions.error || (data.error instanceof Error ? data.error.message : '')
  useEffect(() => {
    const legacyMission = location.pathname.match(/^\/mision\/([a-f0-9]{64})$/)?.[1]
    if (legacyMission) navigate('/chat?m=' + legacyMission, { replace: true })
    else if (location.pathname === '/ajustes') navigate('/chat?ajustes=1', { replace: true })
    else if (['/mision', '/misiones', '/atencion', '/automatizaciones', '/agenda'].includes(location.pathname)) navigate('/chat', { replace: true })
    else if (location.pathname === '/inicio') navigate('/', { replace: true })
  }, [location.pathname, navigate])
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    const timer = window.setInterval(() => setClock(new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })), 60_000)
    window.addEventListener('online', update); window.addEventListener('offline', update)
    return () => { clearInterval(timer); clearTimeout(listeningTimer.current); window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  function openChat(id?: string) {
    const next = new URLSearchParams()
    if (id) next.set('m', id)
    const panel = params.get('lienzo')
    if (id && id === canvasId && panel) next.set('lienzo', panel)
    navigate('/chat' + (next.size ? '?' + next : ''))
  }
  function openResult(mission: Mission, kind: ResultKind) { navigate('/chat?m=' + mission.id + '&lienzo=' + encodeURIComponent(kind + ':' + mission.id)) }
  function closePanel() { const next = new URLSearchParams(params); next.delete('lienzo'); next.delete('ajustes'); navigate(location.pathname + (next.size ? '?' + next : ''), { replace: true }) }
  function focusComposer() { requestAnimationFrame(() => document.getElementById(chat ? 'chat-goal' : 'goal')?.focus()) }
  function startNew() { setBrowserTask(false); setDrafts(current => ({ ...current, new: '' })); navigate('/'); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }
  function typing() { setTypingSignal(value => value + 1); setListening(true); clearTimeout(listeningTimer.current); listeningTimer.current = window.setTimeout(() => setListening(false), 1400) }
  function chooseWord(value: HeroWord) { setWord(value); savePreference('word', value) }
  const showChatComposer = !!selected && (!activeMission || !!activeMission.f1)
  const composer = <Composer value={draft} onChange={setDraft} onSubmit={actions.send} busy={actions.busy} chat={chat} typing={typing} ready={online && (chat ? !!activeMission?.f1 : !browserTask || !theme.loading)} />
  return <><div className={s.app} data-brisa-main>
    <div className="sr-only" role="status" aria-live="polite">{status}</div>
    <a className={s.skip} href={chat ? selected ? showChatComposer ? '#chat-goal' : '#mission-thread' : '#chats-list' : '#goal'}>
      {chat && !selected ? 'Ir a tus chats' : chat && !showChatComposer ? 'Ir a la conversación' : 'Ir al compositor'}
    </a>
    {!chat ? <main className={s.home}>
      <Hero firstName={theme.firstName} loading={loading} word={word} onWord={chooseWord} state={state} status={status} clock={clock} working={working} pending={pending} typingSignal={typingSignal} burstSignal={burstSignal}
        onChat={() => openChat()} onHome={() => navigate('/')} onNew={startNew} onSettings={() => navigate('/chat?ajustes=1')} />
      <div className={s.homeComposer}>{composer}</div>
      <div className={s.presets} role="group" aria-label="Sugerencias de encargo">{copy.presets.map(preset => <button key={preset.id} onClick={() => { setBrowserTask(preset.id === 'browser'); setDraft(preset.text); typing(); focusComposer() }}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d={preset.id === 'web' ? 'M3 5h18v14H3zM3 9h18' : preset.id === 'browser' ? 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18' : preset.id === 'design' ? 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 15l5 5' : 'M4 19V9M10 19V5M16 19v-7M22 19H2'} /></svg>{preset.label}</button>)}</div>
      {error && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => void data.refresh()}>Reintentar</button></div>}
      {!online && <p className={s.notice} role="status">{copy.offline}</p>}
      {loading ? <p className={s.dayLoading} role="status">Preparando tu día…</p> : <DaySection missions={missions} rules={data.rules} open={openChat} toggle={actions.toggle} busy={actions.busy} />}
    </main> : <>
      <div className={s.chatBackdrop} aria-hidden="true" />
      <header className={s.chatHeader}><button className={s.homeButton} onClick={() => navigate('/')}><span aria-hidden="true">‹</span>{copy.home}</button>
        {selected && <button className={s.chatsButton} aria-label="Ver todos los chats" onClick={() => openChat()}>‹ Chats</button>}
        <div className={s.missionHeading}><h1>{selected ? activeMission?.goal ?? 'Abriendo misión…' : 'Tus chats'}</h1>{activeMission && <p>{missionStatus(activeMission)}</p>}</div>
        <button className={s.accountButton} onClick={() => navigate('/chat?' + (selected ? 'm=' + selected + '&' : '') + 'ajustes=1')} aria-label="Cuenta y ajustes"><ParticleOrb size={22} state={selected ? missionState : state} typingSignal={typingSignal} burstSignal={burstSignal} /></button>
      </header>
      <main className={`${s.chatMain} ${hasPanel ? s.withPanel : ''}`}><div className={s.chatColumn}>
        {!online && <p className={s.notice} role="status">{copy.offline}</p>}{error && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => { actions.setError(''); void data.refresh() }}>Reintentar</button></div>}
        {selected ? <Thread key={selected} mission={activeMission} state={missionState} actions={{ openResult, resolve: actions.resolve, reply: () => focusComposer(), control: actions.control, busy: actions.busy || !online }} loading={!activeMission && data.detailLoading} />
          : <MissionChats missions={missions} loading={data.loading} more={!!data.more} loadingMore={data.fetchingMore} open={openChat} create={startNew} loadMore={data.loadMore} />}
        {data.agenda?.pendingEmail.filter(email => !selected || email.missionId === selected).map(email => <section className={s.email} key={email.id}><p>¿Envío la entrega de «{email.title}» a {email.delivery?.to}?</p><div><button onClick={() => actions.resolveEmail(email.id, 'reject')} disabled={actions.busy}>{copy.reject}</button><button onClick={() => actions.resolveEmail(email.id, 'approve')} disabled={actions.busy}>{copy.approve}</button></div></section>)}
        {showChatComposer && <div className={s.chatComposer}>{composer}</div>}
      </div>{hasPanel && <div className={s.canvasSpace} ref={canvasAnchor} aria-hidden="true" />}</main>
    </>}
    <nav className={s.bottomNav} aria-label="Navegación principal"><button onClick={() => navigate('/')} aria-current={!chat ? 'page' : undefined}>{copy.home}</button><button onClick={() => openChat()} aria-current={chat ? 'page' : undefined}>{copy.chat}{pending ? <span>{pending}</span> : null}</button></nav>
  </div>{hasPanel && <CanvasPanel anchor={canvasAnchor} title={settings ? copy.settings : canvasMission?.goal ?? 'Tu resultado'} close={closePanel}>
    <Suspense fallback={<p role="status">Abriendo…</p>}>{settings ? <Settings theme={theme} ownerAccess={ownerAccess} />
      : canvasMission ? <ResultCanvas mission={canvasMission} kind={canvasKind} /> : <p role="status">Abriendo tu resultado…</p>}</Suspense>
  </CanvasPanel>}</>
}
