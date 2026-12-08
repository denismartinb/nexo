import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { RoutineForm, type EditableRoutine } from '../ui/RoutineForm'
import { RouteNotice } from '../ui/RouteNotice'
import { useLocation, useMatch, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, post, RequestError, sessionUserKey } from '../client'
import type { Mission } from '../mission-types'
import { copy } from '../copy/es'
import { Hero } from '../ui/Hero'
import { ParticleOrb, type ParticleZState } from '../ui/ParticleZ'
import { Composer } from '../ui/Composer'
import { DaySection } from '../ui/DaySection'
import { RoutineHistory } from '../ui/RoutineHistory'
import { Thread } from '../ui/Thread'
import { FichaView } from '../mission/FichaView'
import { SinceCard } from '../mission/SinceCard'
import { CanvasPanel } from '../ui/CanvasPanel'
import { resultText, type ResultKind } from '../ui/MissionBlock'
import { RoutineThreadCard } from '../routines/RoutineThreadCard'
import { readReport } from './report'
import { useBrisaData } from './use-brisa-data'
import { useBrisaActions } from './use-brisa-actions'
import { useRouterLive } from './use-router-live'
import { useVisualViewport } from './use-visual-viewport'
import { preference, savePreference } from './preferences'
import { MissionChats, missionStatus } from './MissionChats'
import { needsYou } from './mission-list'
import { useThemeSettings } from './use-theme-settings'
import { useProfileAvatar } from './use-profile-avatar'
import { useChatDeletion } from './use-chat-deletion'
import { MissionNotificationPrompt } from './MissionNotifications'
import { HomeSuggestions } from './MemoryReview'
import { FirstUse } from './FirstUse'
import { House, Layers2, MessageCircle } from 'lucide-react'
import { Glass } from '../ui/Glass'
import { useNativeNavigation, haptic } from './use-native-navigation'
import { useOfflineMissions } from './use-offline-missions'
import { usePullRefresh } from './use-pull-refresh'
import { EdgeTab } from '../edge/EdgeTab'
import { ModePicker } from '../edge/ModePicker'
import s from './Brisa.module.css'

const ResultCanvas = lazy(() => import('./ResultCanvas').then(module => ({ default: module.ResultCanvas })))
const ProfileScreen = lazy(() => import('./ProfileScreen').then(module => ({ default: module.ProfileScreen })))
const LiveBrowser = lazy(() => import('../live-browser').then(module => ({ default: module.LiveBrowser })))
const validId = (value?: string | null) => value && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : undefined

export function Brisa({ ownerAccess, signOut, sessionExpired, canEraseIapData }: { ownerAccess?: boolean; signOut?: () => Promise<void>; sessionExpired?: boolean; canEraseIapData?: boolean }) {
  useVisualViewport()
  useNativeNavigation()
  const location = useLocation(), navigate = useNavigate()
  const [params] = useSearchParams()
  const browserMission = validId(useMatch('/m/:id/navegador')?.params.id)
  const chat = location.pathname === '/chat' || location.pathname === '/misiones' || !!browserMission
  useEffect(() => {
    if (location.pathname === '/chats' || location.pathname === '/chat' && !location.search)
      navigate('/misiones', { replace: true })
  }, [location.pathname, location.search, navigate])
  const canvasParts = params.get('lienzo')?.split(':')
  const requestedCanvas = validId(canvasParts?.[1] ?? canvasParts?.[0])
  const selected = browserMission ?? validId(params.get('m')) ?? requestedCanvas
  const canvasId = requestedCanvas === selected ? requestedCanvas : undefined
  const selection = canvasParts?.[0]
  const canvasKind: ResultKind = selection === 'web' || selection === 'browser' || selection === 'design' || selection === 'deck' ? selection
    : selection?.startsWith('artifact/') && validId(selection.slice(9)) ? `artifact/${selection.slice(9)}` : 'document'
  const settings = location.pathname === '/perfil' || params.has('ajustes')
  const avatar = useProfileAvatar((!chat || settings) && ownerAccess !== false && !sessionExpired)
  const fromHome = (location.state as { homeDistance?: number } | null)?.homeDistance
  const goHome = () => { if (fromHome) navigate(-fromHome); else navigate('/') }
  const routineOpen = chat && !selected && !!validId(params.get('rutina'))
  const hasPanel = !!canvasId
  const canvasAnchor = useRef<HTMLDivElement>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [project, setProject] = useState(false)
  const [attached, setAttached] = useState<Record<string, File[]>>({})
  const draftKey = chat && selected ? selected : 'new'
  const files = attached[draftKey] ?? []
  const setFiles = (files: File[]) => setAttached(current => ({ ...current, [draftKey]: files }))
  const draft = drafts[draftKey] ?? ''
  const [planContext, setPlanContext] = useState<{ mission: string; step?: { id: string; title: string } }>()
  const currentPlanContext = planContext?.mission === selected ? planContext : undefined
  const setDraft = (change: string | ((current: string) => string)) => setDrafts(current => ({ ...current, [draftKey]: typeof change === 'function' ? change(current[draftKey] ?? '') : change }))
  const [browser, setBrowser] = useState(false), [design, setDesign] = useState(false)
  const [routineForm, setRoutineForm] = useState<EditableRoutine | true>()
  const [notifyModeOpen, setNotifyModeOpen] = useState(false)
  useEffect(() => { setNotifyModeOpen(false) }, [location.key])
  const [routineSaveCount, setRoutineSaveCount] = useState(0)
  const [missingControl, setMissingControl] = useState<string>()
  const [firstUse, setFirstUse] = useState(() => preference('first-use', ['show', 'done'], 'show') === 'show')
  function dismissFirstUse() { setFirstUse(false); savePreference('first-use', 'done') }
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }))
  const [online, setOnline] = useState(navigator.onLine), [listening, setListening] = useState(false)
  const [typingSignal, setTypingSignal] = useState(0), [burstSignal, setBurstSignal] = useState(0)
  const listeningTimer = useRef<number | undefined>(undefined)
  const data = useBrisaData(selected)
  const theme = useThemeSettings(data.runner)
  const deletion = useChatDeletion(data.refresh)
  const routine = chat && !selected ? data.rules.find(rule => rule.id === params.get('rutina')) : undefined
  const { working } = data
  const offline = useOfflineMissions(data.missions, online, data.ready && data.runner && !data.loading && !data.error && !sessionExpired, data.refresh)
  const activeMission = data.activeMission ?? (!online ? offline.missions.find(mission => mission.id === selected) : undefined)
  const pull = usePullRefresh(data.refresh)
  const ficha = activeMission?.ficha
  const showFicha = !hasPanel && ficha?.status === 'running' && params.get('v') === 'ficha'
  function switchFicha(view: 'ficha' | 'chat') {
    const next = new URLSearchParams(params)
    next.set('v', view)
    navigate(location.pathname + '?' + next, { replace: true, state: location.state })
  }
  const missions = offline.missions.filter(mission => !deletion.isRemoved(mission.id))
  const routineCapability = useQuery({ queryKey: ['brisa', sessionUserKey(), 'routines-capability'],
    queryFn: async ({ signal }) => await optionalRequest<EditableRoutine[]>('routines', { signal }) ?? null })
  const browserCapability = useQuery({ queryKey: ['brisa', sessionUserKey(), 'browser-capability'], enabled: !chat && !data.runner && ownerAccess !== false,
    queryFn: ({ signal }) => optionalRequest<{ available: boolean }>('browser', { signal }).then(result => result ?? null) })
  const resetPreset = () => { setProject(false); setBrowser(false); setDesign(false) }
  const router = useRouterLive(data.runner && !sessionExpired, data.rules, routineCapability.data)
  const routerLive = router.live
  const actions = useBrisaActions({ routerLive, routineInput: router.routineInput, editRoutine: id => openRoutine(id), missions, runner: data.runner, runnerQuality: theme.loading || theme.unavailable ? undefined : theme.quality,
    draft, setDraft, project, browser, design, files,
    planContext: currentPlanContext ? currentPlanContext.step ? (ficha ? 'Sección: ' : 'Paso: ') + currentPlanContext.step.title + ' (' + currentPlanContext.step.id + ')' : ficha ? 'Ficha' : 'Plan' : undefined,
    routine: !selected && !routerLive && Array.isArray(routineCapability.data) && /\b(?:recuérdame|recuerdame|avísame|avisame|rutina|recordatorio)\b.*\b(?:cada|todos los)\b|^\s*(?:cada|todos los)\b/i.test(draft),
    onRoutine: rule => {
      if (rule) setRoutineSaveCount(count => count + 1)
      setRoutineForm(undefined)
      void routineCapability.refetch()
    },
    refresh: data.refresh, refetchMission: data.refetchMission, refetchRoutines: data.refetchRoutines, refetchAgenda: data.refetchAgenda,
    activeId: chat ? selected : undefined, onSent: () => { setFiles([]); setPlanContext(undefined); resetPreset(); setBurstSignal(value => value + 1) }, openChat })
  const budgetReached = missions.some(mission => mission.block?.kind === 'quota')
  const systemNotice = !online ? copy.offline : sessionExpired ? 'Tu sesión ha caducado. Vuelve a iniciar sesión.' :
    budgetReached ? 'Se ha alcanzado un límite de uso. Puedes revisar el encargo afectado.' : ''
  const pending = data.pending + (data.agenda?.pendingEmail.length ?? 0)
  const waitingId = missions.find(needsYou)?.id ?? data.agenda?.pendingEmail[0]?.missionId
  const state: ParticleZState = working ? 'work' : pending ? 'wait' : 'idle'
  const loading = online && (data.loading || !!data.error && !missions.length)
  const status = !online ? 'Sin conexión' : systemNotice || (loading ? 'Abriendo tu día…' : listening ? 'Te escucho…' : working
    ? `Trabajando en ${working} ${working === 1 ? 'tarea' : 'tareas'}` : pending ? `Necesito tu OK en ${pending} ${pending === 1 ? 'cosa' : 'cosas'}` : 'Todo al día')
  const canvasMission = missions.find(mission => mission.id === canvasId)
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
  const error = sessionExpired ? '' : actions.error || (data.error instanceof Error ? data.error.message : '')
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
    const sameChat = id && id === selected
    const homeDistance = id ? (!chat ? 1 : sameChat ? fromHome : undefined) : undefined
    navigate((id ? '/chat' : '/misiones') + (next.size ? '?' + next : ''), { state: homeDistance ? { homeDistance } : null, replace: !!sameChat, viewTransition: true })
  }
  function openResult(mission: Mission, kind: ResultKind) {
    const homeDistance = !chat ? 1 : fromHome && mission.id === selected ? fromHome + 1 : undefined
    navigate('/chat?m=' + mission.id + (showFicha ? '&v=ficha' : '') + '&lienzo=' + encodeURIComponent(kind + ':' + mission.id), { state: homeDistance ? { homeDistance } : null })
  }
  function closePanel() {
    if (fromHome && fromHome > 1) { navigate(-1); return }
    const next = new URLSearchParams(params)
    next.delete('lienzo'); next.delete('ajustes')
    navigate(location.pathname + (next.size ? '?' + next : ''), { replace: true, state: location.state })
  }
  function focusComposer() { requestAnimationFrame(() => document.getElementById(chat ? 'chat-goal' : 'goal')?.focus()) }
  function startNew() { setDrafts(current => ({ ...current, new: '' })); setAttached(current => ({ ...current, new: [] })); resetPreset(); navigate('/'); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }
  function typing() { setTypingSignal(value => value + 1); setListening(true); clearTimeout(listeningTimer.current); listeningTimer.current = window.setTimeout(() => setListening(false), 1400) }
  const showChatComposer = !!selected && !activeMission?.readOnly
  const composer = <Composer value={draft} onChange={setDraft} onSubmit={() => actions.send()} busy={actions.busy} chat={chat} typing={typing}
    placeholder={showFicha ? 'Pide un cambio…' : undefined}
    {...(!chat && !browser && !design || chat && activeMission && !activeMission.readOnly && !activeMission.browserUrl && !activeMission.design
      ? { files, onFiles: setFiles } : {})}
    ready={!sessionExpired && (online || data.runner) && (chat ? !!activeMission && !activeMission.readOnly : data.ready && (data.runner || !!data.models?.models.some(model => model.available)))} />
  const routed = actions.routed
  const routeNotice = routed && <RouteNotice routed={routed} busy={actions.busy} elsewhere={actions.elsewhere} choose={actions.choose} dismiss={actions.dismissRoute} />
  const notice = systemNotice && <p className={s.notice} role="status">{systemNotice}
    {sessionExpired && <a href="/?_gcp_iap_clear_login_cookie">Volver a iniciar sesión</a>}</p>
  if (browserMission) return <main className={s.browserPage}>
    <header><button className="button secondary" onClick={() => openChat(browserMission)}>Volver a la conversación</button>
      {activeMission && <h1>{activeMission.goal}</h1>}</header>
    {notice}
    {activeMission?.browserUrl ? <Suspense fallback={<p role="status">Abriendo el navegador…</p>}>
      <LiveBrowser key={browserMission} id={browserMission} post={post}
        active={!sessionExpired && !activeMission.readOnly && ['running', 'waiting'].includes(activeMission.state)} />
    </Suspense> : <p role="status">{data.detailLoading ? 'Abriendo la misión…' : 'No hay un navegador disponible para esta misión.'}</p>}
  </main>
  function editRoutine(rule: EditableRoutine | true) { actions.setError(''); setRoutineForm(rule) }
  const createRoutine = Array.isArray(routineCapability.data) && !actions.routineMissing ? () => editRoutine(true) : undefined
  const findEditableRoutine = (id?: string): EditableRoutine | undefined => {
    const rule: EditableRoutine | undefined = data.rules.find(rule => rule.id === id) ?? routineCapability.data?.find(rule => rule.id === id)
    if (!rule || !['schedule', 'interval', 'cron', 'watch'].includes(rule.trigger.kind)) return
    return { ...rule, instruction: rule.instruction ?? (rule.action.kind === 'mission' ? rule.action.goal : rule.action.text),
      trigger: rule.trigger.kind === 'schedule' ? { kind: 'interval', everyMinutes: rule.trigger.everyMinutes } : rule.trigger }
  }
  const openRoutineHistory = (id: string) => navigate('/chat?' + new URLSearchParams({ rutina: id }).toString(), { state: { homeDistance: 1 } })
  const flashRoutine = !chat ? validId(params.get('novedad')) : undefined
  const openRoutine = (id: string) => {
    const rule = findEditableRoutine(id)
    if (rule) editRoutine(rule)
    else openRoutineHistory(id)
  }
  const editableRoutine = findEditableRoutine(routine?.id)
  const routinePanel = routineForm ? <RoutineForm key={routineForm === true ? 'new' : routineForm.id}
    rule={routineForm === true ? undefined : routineForm} busy={actions.busy} error={actions.error}
    close={() => { actions.setError(''); setRoutineForm(undefined) }}
    history={routineForm === true ? undefined : () => { setRoutineForm(undefined); openRoutineHistory(routineForm.id) }}
    save={text => actions.saveRoutine(text, routineForm === true ? undefined : routineForm.id)} /> : null
  if (settings) return <Suspense fallback={<div className="sk" role="status" aria-label="Abriendo perfil" />}><ProfileScreen close={() => navigate('/', { viewTransition: true })} theme={theme} runner={data.runner} ownerAccess={ownerAccess} signOut={signOut} canEraseIapData={canEraseIapData} models={data.models ?? undefined} avatar={avatar} /></Suspense>
  const activity = !selected && !routineOpen && !routineForm && !hasPanel && !sessionExpired && (location.pathname === '/' || location.pathname === '/misiones') &&
    <>{!notifyModeOpen && <EdgeTab missions={missions} route={location.pathname} open={openChat} busy={actions.busy}
      flash={data.flash} openRoutine={id => navigate('/?' + new URLSearchParams({ novedad: id }).toString())}
      mode={() => setNotifyModeOpen(true)} pause={id => actions.resolveAttention(id, 'pause')} reserve={id => actions.resolveAttention(id, 'approve')} />}
      <ModePicker open={notifyModeOpen} show={() => setNotifyModeOpen(true)} close={() => setNotifyModeOpen(false)} /></>
  return <><div className={s.app} data-brisa-main>
    {routinePanel}
    <div className="sr-only" role="status" aria-live="polite">{status}</div>
    <a className={s.skip} href={chat ? selected ? showChatComposer ? '#chat-goal' : '#mission-thread' : '#chats-list' : '#goal'}>
      {chat && !selected ? 'Ir a tus chats' : chat && !showChatComposer ? 'Ir a la conversación' : 'Ir al compositor'}
    </a>
    {!chat ? <main className={s.home} data-screen="home" {...pull.handlers}>
      {(pull.distance > 0 || pull.refreshing) && <p className={s.pull} role="status">{pull.refreshing ? 'Actualizando…' : pull.distance >= 60 ? 'Suelta para actualizar' : 'Desliza para actualizar'}</p>}
      <Hero firstName={theme.firstName} loading={loading} state={state} status={status} clock={clock} working={working} pending={pending} typingSignal={typingSignal} burstSignal={burstSignal}
        onChat={() => openChat()} onApproval={pending && waitingId ? () => document.getElementById('day')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'instant' : 'smooth' }) : undefined} onHome={() => navigate('/')} onSettings={() => navigate('/perfil', { viewTransition: true })} onNotificationMode={!sessionExpired && !routineForm ? () => setNotifyModeOpen(true) : undefined} avatar={avatar} />
      <div className={s.homeComposer}><div aria-live="polite">{routed && (routed.kind === 'ask' || routed.kind === 'routine') && routeNotice}</div>{composer}</div>
      <div className={s.presets} role="group" aria-label="Sugerencias de encargo">{copy.presets.filter(preset => preset.id !== 'browser' || !data.runner && browserCapability.data?.available).map(preset => <button key={preset.id} onClick={() => { setDraft(preset.id === 'browser' ? '' : preset.text); setProject(preset.id === 'web'); setBrowser(preset.id === 'browser'); setDesign(preset.id === 'design'); if (preset.id === 'browser' || preset.id === 'design') setFiles([]); typing(); focusComposer() }}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d={preset.id === 'web' ? 'M3 5h18v14H3zM3 9h18' : preset.id === 'browser' ? 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18' : preset.id === 'design' ? 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 15l5 5' : 'M4 19V9M10 19V5M16 19v-7M22 19H2'} /></svg>{preset.label}</button>)}</div>
      {activity}
      <MissionNotificationPrompt waiting={missions.some(mission => mission.state === 'waiting')} />
      {firstUse && !loading && !working && !missions.length && <div className={s.firstSteps}><button className="button secondary" onClick={() => openChat()}>Ver primeros pasos</button></div>}
      {error && !routineForm && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => void data.refresh()}>Reintentar</button></div>}
      {notice}
      {!!offline.queued && <p className={s.notice} role="status">{offline.queued === 1 ? 'Tu mensaje se enviará al recuperar la conexión.' : 'Tus mensajes se enviarán al recuperar la conexión.'}{offline.error && <button onClick={offline.retry}>Reintentar envío</button>}</p>}
      <HomeSuggestions open={openChat} active={online && ownerAccess !== false} />
      {loading ? <div className={s.homeSkeleton} role="status" aria-label="Preparando tu día"><div className="sk" /><div className="sk" /><div className="sk" /></div> : <DaySection missions={missions} rules={data.rules} recent={data.agenda?.recent ?? []} reminders={data.agenda?.reminders ?? []} remindersUpdating={data.agenda?.remindersUpdating} open={openChat}
        openRoutine={openRoutine} openHistory={openRoutineHistory} createRoutine={createRoutine} routineSaveCount={routineSaveCount} flashRoutine={flashRoutine}
        canEditRoutine={id => !!findEditableRoutine(id)} editRoutine={id => { const rule = findEditableRoutine(id); if (rule) editRoutine(rule) }}
        toggle={actions.toggle} busy={actions.busy} pendingMail={data.agenda?.pendingEmail ?? []} actions={{ ...actions, openResult }} />}
    </main> : <>
      {(selected || routineOpen) && !showFicha && <div className={s.chatBackdrop} aria-hidden="true" />}
      <header className={`${s.chatHeader} ${showFicha ? s.fichaHeader : ''}`}>{!selected && !routineOpen && <button className={s.homeButton} onClick={() => navigate('/')}><span aria-hidden="true">‹</span>{copy.home}</button>}
        {(selected || routineOpen) && <button className={'glass ' + s.chatsButton} aria-label="Volver a Inicio" onClick={goHome}><span aria-hidden="true">‹</span> {copy.home}</button>}
        {!showFicha && (selected || routine) && <div className={`${s.missionHeading} ${selected ? s.selectedHeading : ''}`}><h1>{selected ? activeMission?.goal ?? 'Abriendo misión…' : routine?.title}</h1>{activeMission && <p>{missionStatus(activeMission)}</p>}{routine && <p>{copy.routineHistory}</p>}</div>}
        {ficha?.status === 'running' && <button className={showFicha ? 'glass ' + s.fichaToggle : 'button secondary'} onClick={() => switchFicha(showFicha ? 'chat' : 'ficha')}>{showFicha ? <><MessageCircle size={16} aria-hidden="true" />Conversación</> : 'Ficha'}</button>}
        {selected && !showFicha && <button className={s.chatBrand} onClick={goHome}>
          <ParticleOrb size={22} state={missionState} typingSignal={typingSignal} burstSignal={burstSignal} />
          <span className={s.brandText}><b>{copy.brand}</b><span className={s.headerStatus}>{status}</span></span>
          <span className="sr-only">{copy.home}</span>
        </button>}
      </header>
      <main className={`${s.chatMain} ${hasPanel ? s.withPanel : ''}`}><div className={`${s.chatColumn} ${!selected ? s.chatList : ''}`}>
        {notice}{error && !routineForm && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => { actions.setError(''); void data.refresh() }}>Reintentar</button></div>}
        {editableRoutine && !routinePanel && <button className="button secondary" onClick={() => editRoutine(editableRoutine)}>Editar rutina</button>}
        {!selected && !routineOpen && firstUse && !data.loading && !working && !missions.length && <FirstUse start={() => { dismissFirstUse(); startNew() }} dismiss={dismissFirstUse} />}
        <MissionNotificationPrompt waiting={!sessionExpired && (selected ? activeMission?.state === 'waiting' : missions.some(mission => mission.state === 'waiting'))} />
        {selected && data.since?.missionId === selected && <SinceCard key={'since:' + selected} summary={data.since} markSeen={data.markSeen} />}
        {selected ? showFicha && activeMission && ficha ? <FichaView ficha={ficha} mission={activeMission}
          actions={actions}
          edit={section => { setPlanContext({ mission: selected, step: { id: section.key, title: section.title } }); focusComposer() }}
          openArtifact={id => openResult(activeMission, `artifact/${id}`)}
          send={activeMission.readOnly || actions.busy ? undefined : actions.send} />
          : <Thread key={selected} mission={activeMission} state={missionState} actions={{ openResult, resolve: actions.resolve, resolveAttention: actions.resolveAttention, cancel: actions.cancel, retry: actions.retry, continueAsNew: actions.continueAsNew, busy: actions.busy,
          control: activeMission?.runner && missingControl !== selected ? control : undefined, suggest: actions.send,
          approveConnectors: actions.approveConnectors,
          outputAction: actions.outputAction, planStep: actions.planStep, openFicha: () => switchFicha('ficha'),
          routineCard: id => <RoutineThreadCard rule={data.rules.find(rule => rule.id === id)} disabled={actions.busy || !!activeMission?.readOnly}
            edit={() => openRoutine(id)} toggle={active => actions.toggle(id, active)} />,
          editPlan: step => { setPlanContext({ mission: selected, step }); focusComposer() } }} loading={!activeMission && data.detailLoading} />
          : routine ? <RoutineHistory rule={routine} toggle={actions.toggle} busy={actions.busy} runs={data.agenda?.recent.filter(run => run.ruleId === routine.id) ?? []} open={openChat} />
            : <MissionChats missions={missions} loading={data.loading} more={!!data.more} loadingMore={data.fetchingMore} open={openChat} loadMore={data.loadMore} remove={deletion.remove} start={startNew} />}
        {data.agenda?.pendingEmail.filter(email => routine ? email.ruleId === routine.id : !selected || email.missionId === selected).map(email => <section className={s.email} key={email.id} aria-label="Correo por revisar">
          <p><strong>Para:</strong> {email.delivery?.to}</p><p><strong>Asunto:</strong> {email.title}</p><p><strong>Mensaje:</strong> {email.notice}</p>
          <div><button onClick={() => actions.resolveEmail(email.id, 'reject')} disabled={actions.busy}>{copy.reject}</button><button onClick={() => actions.resolveEmail(email.id, 'approve')} disabled={actions.busy || !email.delivery?.to || !email.notice}>{copy.approve}</button></div></section>)}
        {showChatComposer && <div className={s.chatComposer}>
          <div aria-live="polite">{routed && 'missionId' in routed && routed.missionId === selected && routeNotice}</div>
          {currentPlanContext && <button className="button secondary" aria-label="Quitar contexto del plan"
            onClick={() => { setPlanContext(undefined); focusComposer() }}>{currentPlanContext.step ? (ficha ? '' : 'Paso: ') + currentPlanContext.step.title : ficha ? 'Ficha' : 'Plan'} ×</button>}
          {composer}</div>}
      </div>{hasPanel && <div className={s.canvasSpace} ref={canvasAnchor} aria-hidden="true" />}</main>
    </>}
    {!selected && !routineOpen && <Glass as="nav" className={s.bottomNav} aria-label="Navegación principal"><button className={!chat ? 'lens' : undefined} onClick={() => { haptic(); navigate('/', { viewTransition: true }) }} aria-current={!chat ? 'page' : undefined}><House size={16} />{copy.home}</button><button className={chat ? 'lens' : undefined} onClick={() => { haptic(); openChat() }} aria-current={chat ? 'page' : undefined}><Layers2 size={16} />{copy.v21.missions}{pending ? <span>{pending}</span> : null}</button></Glass>}
    {chat && activity}
  </div>{!!deletion.pending.length && <div className="nx-toast" role="status">{copy.v21.deleteDone}<button onClick={() => deletion.undo(deletion.pending.at(-1)!)}>{copy.v21.undo}</button></div>}
  {deletion.error && <div className="nx-toast" role="status">{deletion.error}<button onClick={deletion.dismissError}>Cerrar</button></div>}
  {hasPanel && <CanvasPanel anchor={canvasAnchor} design={canvasKind === 'design'}
    title={canvasKind === 'design' && canvasMission?.designVersion?.title ? 'Cartel · ' + canvasMission.designVersion.title
      : canvasMission ? (canvasKind === 'document' ? readReport(resultText(canvasMission), canvasMission.goal)?.title : undefined) ?? canvasMission.goal : 'Tu resultado'} close={closePanel}>
    <Suspense fallback={<p role="status">Abriendo…</p>}>{canvasMission ? <ResultCanvas key={canvasMission.id} mission={canvasMission} kind={canvasKind} /> : <p role="status">Abriendo tu resultado…</p>}</Suspense>
  </CanvasPanel>}</>
}
