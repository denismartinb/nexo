import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, post, RequestError, sessionUserKey } from '../client'
import type { Mission } from '../mission-types'
import { copy } from '../copy/es'
import { Hero, type HeroWord } from '../ui/Hero'
import { ParticleOrb, type ParticleZState } from '../ui/ParticleZ'
import { Composer } from '../ui/Composer'
import { DaySection } from '../ui/DaySection'
import { RoutineHistory } from '../ui/RoutineHistory'
import { RoutineConfirmation, RoutineForm, simpleSchedule, type EditableRoutine } from '../ui/RoutineForm'
import { Thread } from '../ui/Thread'
import { CanvasPanel } from '../ui/CanvasPanel'
import type { ResultKind } from '../ui/MissionBlock'
import { useBrisaData } from './use-brisa-data'
import { useBrisaActions } from './use-brisa-actions'
import { useVisualViewport } from './use-visual-viewport'
import { preference, savePreference } from './preferences'
import { MissionChats, missionStatus } from './MissionChats'
import { useThemeSettings } from './use-theme-settings'
import { MissionNotificationPrompt } from './MissionNotifications'
import { HomeSuggestions } from './MemoryReview'
import { FirstUse } from './FirstUse'
import s from './Brisa.module.css'

const ResultCanvas = lazy(() => import('./ResultCanvas').then(module => ({ default: module.ResultCanvas })))
const Settings = lazy(() => import('./Settings').then(module => ({ default: module.Settings })))
const validId = (value?: string | null) => value && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : undefined

export function Brisa({ ownerAccess, signOut, sessionExpired, canEraseIapData }: { ownerAccess?: boolean; signOut?: () => Promise<void>; sessionExpired?: boolean; canEraseIapData?: boolean }) {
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
  const canvasKind: ResultKind = selection === 'web' || selection === 'browser' || selection === 'design' ? selection
    : selection?.startsWith('artifact/') && validId(selection.slice(9)) ? `artifact/${selection.slice(9)}` : 'document'
  const settings = params.has('ajustes')
  const hasPanel = settings || !!canvasId
  const canvasAnchor = useRef<HTMLDivElement>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({}), [project, setProject] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const draftKey = chat && selected ? selected : 'new'
  const draft = drafts[draftKey] ?? ''
  const setDraft = (change: string | ((current: string) => string)) => setDrafts(current => ({ ...current, [draftKey]: typeof change === 'function' ? change(current[draftKey] ?? '') : change }))
  const [browser, setBrowser] = useState(false), [design, setDesign] = useState(false)
  const [routineForm, setRoutineForm] = useState<EditableRoutine | true>()
  const [savedRoutine, setSavedRoutine] = useState<EditableRoutine>()
  const [missingControl, setMissingControl] = useState<string>()
  const [firstUse, setFirstUse] = useState(() => preference('first-use', ['show', 'done'], 'show') === 'show')
  function dismissFirstUse() { setFirstUse(false); savePreference('first-use', 'done') }
  const [word, setWord] = useState<HeroWord>(() => preference('word', ['HAZLO', 'HECHO', 'LISTO'], 'HAZLO'))
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }))
  const [online, setOnline] = useState(navigator.onLine), [listening, setListening] = useState(false)
  const [typingSignal, setTypingSignal] = useState(0), [burstSignal, setBurstSignal] = useState(0)
  const listeningTimer = useRef<number | undefined>(undefined)
  const [quality, setQuality] = useState(() => preference('legacy-quality', ['fast', 'balanced', 'maximum'], 'balanced'))
  const [provider, setProvider] = useState(() => preference('provider', ['automatic', 'claude', 'project'], 'automatic'))
  const data = useBrisaData(selected)
  const routine = chat && !selected ? data.rules.find(rule => rule.id === params.get('rutina')) : undefined
  const { missions, activeMission, working } = data
  const routineCapability = useQuery({ queryKey: ['brisa', sessionUserKey(), 'routines-capability'],
    queryFn: async ({ signal }) => await optionalRequest<EditableRoutine[]>('routines', { signal }) ?? null })
  const browserCapability = useQuery({ queryKey: ['brisa', sessionUserKey(), 'browser-capability'], enabled: !chat && !data.runner && ownerAccess !== false,
    queryFn: ({ signal }) => optionalRequest<{ available: boolean }>('browser', { signal }).then(result => result ?? null) })
  const resetPreset = () => { setProject(false); setBrowser(false); setDesign(false) }
  const actions = useBrisaActions({ missions, models: data.models ?? undefined, quality, runner: data.runner, runnerQuality: theme.quality,
    provider: signOut && !ownerAccess ? 'project' : provider, draft, setDraft, project, browser, design, files,
    routine: Array.isArray(routineCapability.data) && /\b(?:recuérdame|recuerdame|avísame|avisame|rutina|recordatorio)\b.*\b(?:cada|todos los)\b|^\s*(?:cada|todos los)\b/i.test(draft),
    onRoutine: rule => { setSavedRoutine(rule); setRoutineForm(undefined); void routineCapability.refetch() },
    refresh: data.refresh, refetchMission: data.refetchMission, refetchRoutines: data.refetchRoutines, refetchAgenda: data.refetchAgenda,
    activeId: chat ? selected : undefined, onSent: () => { if (!selected) setFiles([]); resetPreset(); setBurstSignal(value => value + 1) }, openChat })
  const budgetReached = missions.some(mission => mission.block?.kind === 'quota')
  const systemNotice = !online ? copy.offline : sessionExpired ? 'Tu sesión ha caducado. Vuelve a iniciar sesión.' :
    budgetReached ? 'Se ha alcanzado un límite de uso. Puedes revisar el encargo afectado.' : ''
  const pending = data.pending + (data.agenda?.pendingEmail.length ?? 0)
  const waitingId = missions.find(mission => mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice))?.id ?? data.agenda?.pendingEmail[0]?.missionId
  const state: ParticleZState = working ? 'work' : pending ? 'wait' : 'idle'
  const loading = data.loading || !!data.error && !missions.length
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
    navigate('/chat' + (next.size ? '?' + next : ''))
  }
  function openResult(mission: Mission, kind: ResultKind) { navigate('/chat?m=' + mission.id + '&lienzo=' + encodeURIComponent(kind + ':' + mission.id)) }
  function closePanel() { const next = new URLSearchParams(params); next.delete('lienzo'); next.delete('ajustes'); navigate(location.pathname + (next.size ? '?' + next : ''), { replace: true }) }
  function focusComposer() { requestAnimationFrame(() => document.getElementById(chat ? 'chat-goal' : 'goal')?.focus()) }
  function startNew() { setDrafts(current => ({ ...current, new: '' })); setFiles([]); resetPreset(); navigate('/'); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }
  function typing() { setTypingSignal(value => value + 1); setListening(true); clearTimeout(listeningTimer.current); listeningTimer.current = window.setTimeout(() => setListening(false), 1400) }
  function chooseWord(value: HeroWord) { setWord(value); savePreference('word', value) }
  const showChatComposer = !!selected && !activeMission?.readOnly
  const composer = <Composer value={draft} onChange={setDraft} onSubmit={() => actions.send()} busy={actions.busy} chat={chat} typing={typing}
    {...(!chat && !browser && !design ? { files, onFiles: setFiles } : {})}
    ready={online && !sessionExpired && (chat ? !!activeMission && !activeMission.readOnly : data.ready && (data.runner || !!data.models?.models.some(model => model.available)))} />
  const notice = systemNotice && <p className={s.notice} role="status">{systemNotice}
    {sessionExpired && <a href="/?_gcp_iap_clear_login_cookie">Volver a iniciar sesión</a>}</p>
  function editRoutine(rule: EditableRoutine | true) { setSavedRoutine(undefined); actions.setError(''); setRoutineForm(rule) }
  const createRoutine = Array.isArray(routineCapability.data) && !actions.routineMissing ? () => editRoutine(true) : undefined
  const editableRoutine = routineCapability.data?.find(rule => rule.id === routine?.id && simpleSchedule(rule))
  const routinePanel = routineForm ? <RoutineForm key={routineForm === true ? 'new' : routineForm.id}
    rule={routineForm === true ? undefined : routineForm} busy={actions.busy} error={actions.error}
    close={() => { actions.setError(''); setRoutineForm(undefined) }}
    save={text => actions.saveRoutine(text, routineForm === true ? undefined : routineForm.id)} />
    : savedRoutine && <RoutineConfirmation rule={savedRoutine} edit={simpleSchedule(savedRoutine) ? () => editRoutine(savedRoutine) : undefined} />
  return <><div className={s.app} data-brisa-main>
    <div className="sr-only" role="status" aria-live="polite">{status}</div>
    <a className={s.skip} href={chat ? selected ? showChatComposer ? '#chat-goal' : '#mission-thread' : '#chats-list' : '#goal'}>
      {chat && !selected ? 'Ir a tus chats' : chat && !showChatComposer ? 'Ir a la conversación' : 'Ir al compositor'}
    </a>
    {!chat ? <main className={s.home}>
      <Hero firstName={theme.firstName} loading={loading} word={word} onWord={chooseWord} state={state} status={status} clock={clock} working={working} pending={pending} typingSignal={typingSignal} burstSignal={burstSignal}
        onChat={() => openChat()} onApproval={pending && waitingId ? () => openChat(waitingId) : undefined} onHome={() => navigate('/')} onNew={startNew} onSettings={() => navigate('/chat?ajustes=1')} />
      <div className={s.homeComposer}>{composer}</div>
      <div className={s.presets} role="group" aria-label="Sugerencias de encargo">{copy.presets.filter(preset => preset.id !== 'browser' || !data.runner && browserCapability.data?.available).map(preset => <button key={preset.id} onClick={() => { setDraft(preset.id === 'browser' ? '' : preset.text); setProject(preset.id === 'web'); setBrowser(preset.id === 'browser'); setDesign(preset.id === 'design'); if (preset.id === 'browser' || preset.id === 'design') setFiles([]); typing(); focusComposer() }}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d={preset.id === 'web' ? 'M3 5h18v14H3zM3 9h18' : preset.id === 'browser' ? 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18' : preset.id === 'design' ? 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM15 15l5 5' : 'M4 19V9M10 19V5M16 19v-7M22 19H2'} /></svg>{preset.label}</button>)}</div>
      <MissionNotificationPrompt waiting={missions.some(mission => mission.state === 'waiting')} />
      {firstUse && !loading && !working && !missions.length && <div className={s.firstSteps}><button className="button secondary" onClick={() => openChat()}>Ver primeros pasos</button></div>}
      {error && !routineForm && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => void data.refresh()}>Reintentar</button></div>}
      {notice}
      <HomeSuggestions open={openChat} active={online && ownerAccess !== false} />
      {loading ? <p className={s.dayLoading} role="status">Preparando tu día…</p> : <DaySection missions={missions} rules={data.rules} recent={data.agenda?.recent ?? []} open={openChat}
        openRoutine={id => navigate('/chat?' + new URLSearchParams({ rutina: id }).toString())} createRoutine={createRoutine} routinePanel={routinePanel} toggle={actions.toggle} busy={actions.busy} />}
    </main> : <>
      <div className={s.chatBackdrop} aria-hidden="true" />
      <header className={s.chatHeader}>{!selected && !routine && <button className={s.homeButton} onClick={() => navigate('/')}><span aria-hidden="true">‹</span>{copy.home}</button>}
        {(selected || routine) && <button className={s.chatsButton} aria-label="Ver todos los chats" onClick={() => openChat()}><span aria-hidden="true">‹</span> Chats</button>}
        <div className={`${s.missionHeading} ${selected ? s.selectedHeading : ''}`}><h1>{selected ? activeMission?.goal ?? 'Abriendo misión…' : routine?.title ?? 'Tus chats'}</h1>{activeMission && <p>{missionStatus(activeMission)}</p>}{routine && <p>{copy.routineHistory}</p>}</div>
        <button className={`${s.accountButton} ${selected ? s.chatBrand : ''}`} onClick={() => navigate('/chat?' + (selected ? 'm=' + selected + '&' : '') + 'ajustes=1')} aria-label={selected ? undefined : 'Cuenta y ajustes'} title="Cuenta y ajustes"><ParticleOrb size={22} state={selected ? missionState : state} typingSignal={typingSignal} burstSignal={burstSignal} />
          {selected && <><span className={s.brandText}><b>{copy.brand}</b><span className={s.headerStatus}>{status}</span></span><span className={s.accountLabel}>Cuenta y ajustes</span></>}
        </button>
      </header>
      <main className={`${s.chatMain} ${hasPanel ? s.withPanel : ''}`}><div className={`${s.chatColumn} ${!selected ? s.chatList : ''}`}>
        {notice}{error && !routineForm && <div className={s.notice} role="alert"><p>{error}</p><button onClick={() => { actions.setError(''); void data.refresh() }}>Reintentar</button></div>}
        {routinePanel}
        {editableRoutine && !routinePanel && <button className="button secondary" onClick={() => editRoutine(editableRoutine)}>Editar rutina</button>}
        {!selected && !routine && firstUse && !data.loading && !working && !missions.length && <FirstUse start={() => { dismissFirstUse(); startNew() }} settings={() => navigate('/chat?ajustes=1')} dismiss={dismissFirstUse} />}
        <MissionNotificationPrompt waiting={!sessionExpired && (selected ? activeMission?.state === 'waiting' : missions.some(mission => mission.state === 'waiting'))} />
        {selected ? <Thread key={selected} mission={activeMission} state={missionState} actions={{ openResult, resolve: actions.resolve, resolveAttention: actions.resolveAttention, cancel: actions.cancel, retry: actions.retry, busy: actions.busy,
          control: activeMission?.runner && missingControl !== selected ? control : undefined }} loading={!activeMission && data.detailLoading} />
          : routine ? <RoutineHistory rule={routine} toggle={actions.toggle} busy={actions.busy} runs={data.agenda?.recent.filter(run => run.ruleId === routine.id) ?? []} open={openChat} />
            : <MissionChats missions={missions} loading={data.loading} more={!!data.more} loadingMore={data.fetchingMore} open={openChat} create={startNew} loadMore={data.loadMore} />}
        {data.agenda?.pendingEmail.filter(email => routine ? email.ruleId === routine.id : !selected || email.missionId === selected).map(email => <section className={s.email} key={email.id} aria-label="Correo por revisar">
          <p><strong>Para:</strong> {email.delivery?.to}</p><p><strong>Asunto:</strong> {email.title}</p><p><strong>Mensaje:</strong> {email.notice}</p>
          <div><button onClick={() => actions.resolveEmail(email.id, 'reject')} disabled={actions.busy}>{copy.reject}</button><button onClick={() => actions.resolveEmail(email.id, 'approve')} disabled={actions.busy || !email.delivery?.to || !email.notice}>{copy.approve}</button></div></section>)}
        {showChatComposer && <div className={s.chatComposer}>{composer}</div>}
      </div>{hasPanel && <div className={s.canvasSpace} ref={canvasAnchor} aria-hidden="true" />}</main>
    </>}
    <nav className={s.bottomNav} aria-label="Navegación principal"><button onClick={() => navigate('/')} aria-current={!chat ? 'page' : undefined}>{copy.home}</button><button onClick={() => openChat()} aria-current={chat ? 'page' : undefined}>Chat{pending ? <span>{pending}</span> : null}</button></nav>
  </div>{hasPanel && <CanvasPanel anchor={canvasAnchor} design={!settings && canvasKind === 'design'}
    title={settings ? copy.settings : canvasKind === 'design' && canvasMission?.designVersion?.title ? 'Cartel · ' + canvasMission.designVersion.title : canvasMission?.goal ?? 'Tu resultado'} close={closePanel}>
    <Suspense fallback={<p role="status">Abriendo…</p>}>{settings ? <Settings theme={theme} runner={data.runner} ownerAccess={ownerAccess} signOut={signOut} canEraseIapData={canEraseIapData} quality={quality} onQuality={value => { setQuality(value as typeof quality); savePreference('legacy-quality', value) }} provider={provider} onProvider={value => { setProvider(value as typeof provider); savePreference('provider', value) }} hasPersonal={!!data.models?.models.some(model => model.provider === 'claude' && model.available)} />
      : canvasMission ? <ResultCanvas key={canvasMission.id} mission={canvasMission} kind={canvasKind} /> : <p role="status">Abriendo tu resultado…</p>}</Suspense>
  </CanvasPanel>}</>
}
