import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { optionalRequest, post, RequestError, request, sessionUserKey } from '../client'
import { mergeSnapshot } from '../live-sync'
import type { Mission } from '../mission-types'
import { copy } from '../copy/es'
import { Hero } from '../ui/Hero'
import { SettingsButton } from '../ui/SettingsButton'
import { ParticleOrb, type ParticleZState } from '../ui/ParticleZ'
import { Composer } from '../ui/Composer'
import { DaySection } from '../ui/DaySection'
import { RoutineHistory } from '../ui/RoutineHistory'
import { RoutineForm } from '../ui/RoutineForm'
import { Thread } from '../ui/Thread'
import { CanvasPanel } from '../ui/CanvasPanel'
import type { ResultKind } from '../ui/MissionBlock'
import { useBrisaData } from './use-brisa-data'
import { useChatDeletion } from './use-chat-deletion'
import { useBrisaActions, type SavedRoutine } from './use-brisa-actions'
import { useVisualViewport } from './use-visual-viewport'
import { preference, savePreference } from './preferences'
import { MissionChats, missionStatus } from './MissionChats'
import { useThemeSettings } from './use-theme-settings'
import { FirstUse } from './FirstUse'
import { brisaMission } from './runner-mission'
import { MissionNotificationPrompt } from './MissionNotifications'
import s from './Brisa.module.css'

const ResultCanvas = lazy(() => import('./ResultCanvas').then(module => ({ default: module.ResultCanvas })))
const Settings = lazy(() => import('./Settings').then(module => ({ default: module.Settings })))
const validId = (value?: string | null) => value && /^[a-f0-9]{64}$/.test(value) ? value : undefined

export function Brisa({ ownerAccess, sessionExpired }: { ownerAccess?: boolean; sessionExpired?: boolean }) {
  const theme = useThemeSettings()
  useVisualViewport()
  const location = useLocation(), navigate = useNavigate()
  const [params] = useSearchParams()
  const chat = location.pathname === '/chat'
  const canvasParts = params.get('lienzo')?.split(':')
  const requestedCanvas = validId(canvasParts?.[1] ?? canvasParts?.[0])
  const selected = validId(params.get('m')) ?? requestedCanvas
  const canvasId = requestedCanvas === selected ? requestedCanvas : undefined
  const canvasKind: ResultKind = canvasParts?.[0] === 'web' || canvasParts?.[0] === 'browser' || canvasParts?.[0] === 'design' ? canvasParts[0] : 'document'
  const settings = params.has('ajustes')
  const hasPanel = !!canvasId
  const canvasAnchor = useRef<HTMLDivElement>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [project, setProject] = useState(false)
  const draftKey = chat && selected ? selected : 'new'
  const draft = drafts[draftKey] ?? ''
  const setDraft = (change: string | ((current: string) => string)) => setDrafts(current => ({ ...current, [draftKey]: typeof change === 'function' ? change(current[draftKey] ?? '') : change }))
  const [browser, setBrowser] = useState(false), [design, setDesign] = useState(false)
  const [routineForm, setRoutineForm] = useState<SavedRoutine | true>()
  const [routineSaveCount, setRoutineSaveCount] = useState(0)
  const [missingControl, setMissingControl] = useState<string>()
  const [firstUse, setFirstUse] = useState(() => preference('first-use', ['show', 'done'], 'show') === 'show')
  function dismissFirstUse() { setFirstUse(false); savePreference('first-use', 'done') }
  const [quality, setQuality] = useState(() => preference('quality', ['fast', 'balanced', 'maximum'], 'balanced'))
  const [provider, setProvider] = useState(() => preference('provider', ['automatic', 'claude', 'project'], 'automatic'))
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }))
  const [online, setOnline] = useState(navigator.onLine), [listening, setListening] = useState(false)
  const [typingSignal, setTypingSignal] = useState(0), [burstSignal, setBurstSignal] = useState(0)
  const listeningTimer = useRef<number | undefined>(undefined)
  const data = useBrisaData(!chat || !selected)
  const deletion = useChatDeletion(data.refresh)
  const routine = chat && !selected ? data.rules.find(rule => rule.id === params.get('rutina')) : undefined
  const targetId = canvasId ?? selected
  const targeted = useQuery({ queryKey: ['brisa', sessionUserKey(), 'mission', targetId],
    enabled: !!targetId,
    queryFn: async ({ signal }) => brisaMission(await request<Parameters<typeof brisaMission>[0]>('missions/' + targetId, { signal })), gcTime: 0,
    refetchInterval: query => query.state.data && ['queued', 'running'].includes(query.state.data.state) ? 1200 : query.state.data?.state === 'waiting' ? 5000 : false })
  const snapshots = new Map<string, Mission>()
  for (const mission of [...(data.day?.missions ?? []), ...data.missions, ...(targeted.data ? [targeted.data] : [])]) snapshots.set(mission.id, mergeSnapshot(snapshots.get(mission.id), mission))
  const missions = [...snapshots.values()].filter(mission => !deletion.hidden.includes(mission.id))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
  const routineCapability = useQuery({ queryKey: ['brisa', sessionUserKey(), 'routines-capability'],
    queryFn: async ({ signal }) => await optionalRequest<SavedRoutine[]>('routines', { signal }) ?? null })
  const browserCapability = useQuery({ queryKey: ['brisa', sessionUserKey(), 'browser-capability'], enabled: !chat && ownerAccess !== false,
    queryFn: ({ signal }) => optionalRequest<{ available: boolean }>('browser', { signal }) })
  const openRoutine = (id: string) => navigate('/chat?' + new URLSearchParams({ rutina: id }).toString())
  const resetPreset = () => { setProject(false); setBrowser(false); setDesign(false) }
  const actions = useBrisaActions({ missions, models: data.models, quality, provider, draft, setDraft, project, browser, design,
    routine: Array.isArray(routineCapability.data) && /\b(?:recuérdame|recuerdame|avísame|avisame|rutina|recordatorio)\b.*\b(?:cada|todos los)\b|^\s*(?:cada|todos los)\b/i.test(draft),
    onRoutine: rule => {
      if (rule) setRoutineSaveCount(count => count + 1)
      setRoutineForm(undefined)
      void routineCapability.refetch()
    },
    refresh: data.refresh, activeId: chat ? selected : undefined, onSent: () => { resetPreset(); setBurstSignal(value => value + 1) }, openChat })
  const working = data.day?.working ?? 0
  const budgetReached = missions.some(mission => mission.block?.kind === 'quota')
  const systemNotice = !online ? copy.offline : sessionExpired ? 'Tu sesión ha caducado. Vuelve a iniciar sesión.' :
    budgetReached ? 'Se ha alcanzado un límite de uso. Puedes revisar el encargo afectado.' : ''
  const pending = (data.day?.pending ?? 0) + (data.agenda?.pendingEmail.length ?? 0)
  const waitingId = missions.find(mission => mission.decisions.some(decision => !decision.choice))?.id ?? data.agenda?.pendingEmail[0]?.missionId
  const state: ParticleZState = working ? 'work' : pending ? 'wait' : 'idle'
  const loading = data.loading || !data.day || !!data.error && !missions.length
  const status = !online ? 'Sin conexión' : systemNotice || (loading ? 'Abriendo tu día…' : listening ? 'Te escucho…' : working
    ? `Trabajando en ${working} ${working === 1 ? 'tarea' : 'tareas'}` : pending ? `Necesito tu OK en ${pending} ${pending === 1 ? 'cosa' : 'cosas'}` : 'Todo al día')
  const canvasMission = missions.find(mission => mission.id === canvasId)
  const activeMission = missions.find(mission => mission.id === selected)
  function control(action: 'pause' | 'resume') {
    if (!activeMission) return
    void actions.perform(async () => {
      try { await post('missions/' + activeMission.id + '/control', { action }) }
      catch (error) {
        if (!(error instanceof RequestError) || error.status !== 404) throw error
        setMissingControl(activeMission.id)
      }
    })
  }
  const missionState: ParticleZState = activeMission && ['queued', 'running'].includes(activeMission.state) ? 'work' : activeMission?.state === 'waiting' ? 'wait' : 'idle'
  const error = sessionExpired ? '' : actions.error || (data.error instanceof Error ? data.error.message : '') || (targeted.error instanceof Error ? targeted.error.message : '')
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
  function startNew() { setDrafts(current => ({ ...current, new: '' })); resetPreset(); navigate('/'); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }
  function typing() { setTypingSignal(value => value + 1); setListening(true); clearTimeout(listeningTimer.current); listeningTimer.current = window.setTimeout(() => setListening(false), 1400) }
  const composer = <Composer value={draft} onChange={setDraft} onSubmit={() => actions.send()} busy={actions.busy} chat={chat} typing={typing} ready={online && !sessionExpired && !activeMission?.readOnly && (!chat || !selected || !!activeMission) && !!data.models?.models.some(model => model.available)} />
  const notice = systemNotice && <p className={s.notice} role="status">{systemNotice}
    {sessionExpired && <a href="/?_gcp_iap_clear_login_cookie">Volver a iniciar sesión</a>}</p>
  function editRoutine(rule: SavedRoutine | true) { actions.setError(''); setRoutineForm(rule) }
  const createRoutine = Array.isArray(routineCapability.data) && !actions.routineMissing ? () => editRoutine(true) : undefined
  const findEditableRoutine = (id?: string) => routineCapability.data?.find(rule => rule.id === id && rule.editable)
  const editableRoutine = findEditableRoutine(routine?.id)
  const routinePanel = routineForm ? <RoutineForm key={routineForm === true ? 'new' : routineForm.id}
    rule={routineForm === true ? undefined : routineForm} busy={actions.busy} error={actions.error}
    close={() => { actions.setError(''); setRoutineForm(undefined) }}
    save={text => actions.saveRoutine(text, routineForm === true ? undefined : routineForm.id)} /> : null
  if (settings) return <main className={s.settingsScreen}>
    <button className="button secondary" onClick={() => navigate('/')}><span aria-hidden="true">‹ </span>{copy.home}</button>
    <h1>{copy.settings}</h1>
    <Suspense fallback={<p role="status">Abriendo ajustes…</p>}><Settings theme={theme} ownerAccess={ownerAccess} quality={quality} onQuality={value => { setQuality(value as typeof quality); savePreference('quality', value) }} provider={provider} onProvider={value => { setProvider(value as typeof provider); savePreference('provider', value) }} hasPersonal={!!data.models?.models.some(model => model.provider === 'claude' && model.available)} /></Suspense>
  </main>
  return <><div className={s.app} data-brisa-main>
    {routinePanel}
    <div className="sr-only" role="status" aria-live="polite">{status}</div>
    <a className={s.skip} href={chat ? selected ? '#chat-goal' : '#chats-list' : '#goal'}>{chat && !selected ? 'Ir a tus chats' : 'Ir al compositor'}</a>
    {!chat ? <main className={s.home}>
      <Hero firstName={theme.firstName} loading={loading} state={state} status={status} clock={clock} working={working} pending={pending} typingSignal={typingSignal} burstSignal={burstSignal}
        onChat={() => openChat()} onApproval={pending && waitingId ? () => openChat(waitingId) : undefined} onHome={() => navigate('/')} onSettings={() => navigate('/chat?ajustes=1')} />
      <div className={s.homeComposer}>{composer}</div>
      <div className={s.presets} role="group" aria-label="Sugerencias de encargo">{copy.presets.filter(preset => preset.id !== 'browser' || browserCapability.data?.available).map(preset => <button key={preset.id} onClick={() => { setDraft(preset.id === 'browser' ? '' : preset.text); setProject(preset.id === 'web'); setBrowser(preset.id === 'browser'); setDesign(preset.id === 'design'); typing(); focusComposer() }}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d={preset.id === 'web' ? 'M3 5h18v14H3zM3 9h18' : preset.id === 'browser' ? 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18' : preset.id === 'design' ? 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 15l5 5' : 'M4 19V9M10 19V5M16 19v-7M22 19H2'} /></svg>{preset.label}</button>)}</div>
      {firstUse && !loading && !working && !missions.length && <div className={s.firstSteps}><button className="button secondary" onClick={() => openChat()}>Ver primeros pasos</button></div>}
      {error && !routineForm && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => void data.refresh()}>Reintentar</button></div>}
      {notice}
      {loading ? <p className={s.dayLoading} role="status">Preparando tu día…</p> : <DaySection missions={missions} rules={data.rules} open={openChat}
        openRoutine={openRoutine} createRoutine={createRoutine} routineSaveCount={routineSaveCount}
        canEditRoutine={id => !!findEditableRoutine(id)} editRoutine={id => { const rule = findEditableRoutine(id); if (rule) editRoutine(rule) }}
        toggle={actions.toggle} busy={actions.busy} pendingMail={data.agenda?.pendingEmail ?? []} actions={{ ...actions, openResult }} />}
    </main> : <>
      <div className={s.chatBackdrop} aria-hidden="true" />
      <header className={s.chatHeader}>{!selected && !routine && <button className={s.homeButton} onClick={() => navigate('/')}><span aria-hidden="true">‹</span>{copy.home}</button>}
        {(selected || routine) && <button className={s.chatsButton} aria-label="Ver todos los chats" onClick={() => openChat()}><span aria-hidden="true">‹</span> Chats</button>}
        <div className={`${s.missionHeading} ${selected ? s.selectedHeading : ''}`}><h1>{selected ? activeMission?.goal ?? 'Abriendo misión…' : routine?.title ?? 'Tus chats'}</h1>{activeMission && <p>{missionStatus(activeMission)}</p>}{routine && <p>{copy.routineHistory}</p>}</div>
        {selected && <button className={s.chatBrand} onClick={() => navigate('/')}>
          <ParticleOrb size={22} state={missionState} typingSignal={typingSignal} burstSignal={burstSignal} />
          <span className={s.brandText}><b>{copy.brand}</b><span className={s.headerStatus}>{status}</span></span>
          <span className="sr-only">{copy.home}</span>
        </button>}
        <SettingsButton className={s.settings} onClick={() => navigate('/chat?' + (selected ? 'm=' + selected + '&' : '') + 'ajustes=1')} />
      </header>
      <main className={`${s.chatMain} ${hasPanel ? s.withPanel : ''}`}><div className={`${s.chatColumn} ${!selected ? s.chatList : ''}`}>
        {notice}{error && !routineForm && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => { actions.setError(''); void data.refresh() }}>Reintentar</button></div>}
        {editableRoutine && !routinePanel && <button className="button secondary" onClick={() => editRoutine(editableRoutine)}>Editar rutina</button>}
        {selected && params.get('aviso') === 'aprobacion-cambio' && <p className={s.notice} role="status">No se pudo aprobar desde el aviso. Revisa en este chat si todavía hace falta tu aprobación.</p>}
        {!selected && !routine && firstUse && !data.loading && !working && !missions.length && <FirstUse start={() => { dismissFirstUse(); startNew() }} settings={() => navigate('/chat?ajustes=1')} dismiss={dismissFirstUse} />}
        <MissionNotificationPrompt waiting={!sessionExpired && (selected ? activeMission?.state === 'waiting' : missions.some(mission => mission.state === 'waiting'))} />
        {selected ? <Thread key={selected} mission={activeMission} state={missionState} actions={{ openResult, resolve: actions.resolve, cancel: actions.cancel, retry: actions.retry, busy: actions.busy,
          control: activeMission?.runner && missingControl !== selected ? control : undefined }} loading={!activeMission && targeted.isPending} />
          : routine ? <RoutineHistory rule={routine} toggle={actions.toggle} busy={actions.busy} runs={data.agenda?.recent.filter(run => run.ruleId === routine.id) ?? []} open={openChat} />
            : <MissionChats missions={missions} loading={data.loading} more={!!data.more} loadingMore={data.fetchingMore} open={openChat} loadMore={data.loadMore} remove={deletion.remove} />}
        {data.agenda?.pendingEmail.filter(email => routine ? email.ruleId === routine.id : !selected || email.missionId === selected).map(email => <section className={s.email} key={email.id} aria-label="Correo por revisar">
          <p><strong>Para:</strong> {email.delivery?.to}</p><p><strong>Asunto:</strong> {email.title}</p><p><strong>Mensaje:</strong> {email.notice}</p>
          <div><button onClick={() => actions.resolveEmail(email.id, 'reject')} disabled={actions.busy}>{copy.reject}</button><button onClick={() => actions.resolveEmail(email.id, 'approve')} disabled={actions.busy || !email.delivery?.to || !email.notice}>{copy.approve}</button></div></section>)}
        {selected && !activeMission?.readOnly && <div className={s.chatComposer}>{composer}</div>}
      </div>{hasPanel && <div className={s.canvasSpace} ref={canvasAnchor} aria-hidden="true" />}</main>
    </>}
    {(deletion.pending.length > 0 || deletion.error) && <div className={s.deletionNotices}>
      {deletion.pending.map(id => <div className={s.deletionToast} key={id}><span role="status">Chat borrado</span><span aria-hidden="true"> · </span><button type="button" onClick={() => deletion.undo(id)}>Deshacer</button></div>)}
      {deletion.error && <p className={s.deletionToast} role="alert">{deletion.error}</p>}
    </div>}
    <nav className={s.bottomNav} aria-label="Navegación principal"><button onClick={() => navigate('/')} aria-current={!chat ? 'page' : undefined}>{copy.home}</button><button onClick={() => openChat()} aria-current={chat ? 'page' : undefined}>Chat{pending ? <span>{pending}</span> : null}</button></nav>
  </div>{hasPanel && <CanvasPanel anchor={canvasAnchor} design={canvasKind === 'design'}
    title={canvasKind === 'design' && canvasMission?.designVersion?.title ? 'Cartel · ' + canvasMission.designVersion.title : canvasMission?.goal ?? 'Tu resultado'} close={closePanel}>
    <Suspense fallback={<p role="status">Abriendo…</p>}>{canvasMission ? <ResultCanvas key={canvasMission.id} mission={canvasMission} kind={canvasKind} /> : <p role="status">Abriendo tu resultado…</p>}</Suspense>
  </CanvasPanel>}</>
}
