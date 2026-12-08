import { useRef, useState } from 'react'
import { post, request, RequestError, sessionUserKey } from '../client'
import { queueMessage } from './offline-store'
import type { Mission } from '../mission-types'
import type { OutputAction } from '../outputs/types'
import type { ConnectorDecision } from '../ui/MissionBlock'
import type { EditableRoutine, RoutineInput } from '../ui/RoutineForm'
import type { Routed, RouteTarget } from '../ui/RouteNotice'

/** Respuesta de `POST /v1/route` (P14/P15). */
type RouteReply = {
  apply: boolean; outcome: string; targets?: RouteTarget[]; profile?: { source: string; recurring?: boolean }
  decision: { kind: 'continue' | 'routine_edit'; id: string } | { kind: 'answer_pending'; id: string } | { kind: 'ask'; candidates: { id: string }[] }
    | { kind: 'new'; contextFrom?: string }
}

type Options = {
  missions: Mission[]; draft: string; runner: boolean; runnerQuality?: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  refresh: () => Promise<unknown>; openChat: (id?: string) => void;
  refetchMission: (id: string) => Promise<unknown>;
  refetchRoutines: () => Promise<unknown>; refetchAgenda: () => Promise<unknown>;
  activeId?: string; onSent: () => void; project: boolean; browser: boolean; design: boolean; routine: boolean;
  files?: File[]; planContext?: string;
  onRoutine: (rule?: EditableRoutine) => void;
  /** P15 · `router.live`: Inicio pregunta al enrutador antes de crear. */
  routerLive?: boolean;
  /** Configuración actual de una rutina, para poder deshacer «Cambio la rutina…». */
  routineInput?: (id: string) => RoutineInput | undefined;
  /** Abre el formulario de una rutina cuando el cambio en lenguaje natural no se puede preparar. */
  editRoutine?: (id: string) => void;
}

async function encodeFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return { name: file.name, data: btoa(binary) }
}

export function useBrisaActions(options: Options) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [routineMissing, setRoutineMissing] = useState(false)
  const requestKey = useRef<{ payload: string; key: string } | null>(null)
  const inFlight = useRef(false)
  // P15: lo último que hizo el enrutador (chip u hoja) y cómo deshacer un cambio de rutina.
  const [routed, setRouted] = useState<Routed>()
  const routineUndo = useRef<{ ruleId: string; previous: RoutineInput }>(undefined)
  const keys = useRef(new Map<string, string>())
  /** Una clave por intención (mismo texto, mismo destino): reintentar no duplica. */
  const keyFor = (...parts: unknown[]) => {
    const id = JSON.stringify(parts)
    let key = keys.current.get(id)
    if (!key) { key = crypto.randomUUID(); keys.current.set(id, key) }
    return key
  }
  const forget = (...parts: unknown[]) => keys.current.delete(JSON.stringify(parts))
  async function perform(work: () => Promise<unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true); setError('')
    try { await work(); if (!options.runner) await options.refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No he podido completar la operación.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  async function saveRoutine(input: { text: string } | RoutineInput, id?: string) {
    const payload = JSON.stringify(input)
    if (requestKey.current?.payload !== payload) requestKey.current = { payload, key: crypto.randomUUID() }
    try {
      const next = id ? await request<EditableRoutine>('routines/' + id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: payload,
      }) : await post<Mission | EditableRoutine>('routines', input, { 'Idempotency-Key': requestKey.current.key })
      requestKey.current = null
      if ('state' in next) { options.onRoutine(); options.openChat(next.id) }
      else options.onRoutine(next)
      if (options.runner) await options.refetchRoutines()
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 404 || id) throw error
      setRoutineMissing(true)
      throw new Error('La creación de rutinas no está disponible. Conservé tu petición.')
    }
  }
  /** Crea una misión desde Inicio (Runner). `contextFrom`: la anterior de la que sigue el hilo. */
  async function createMission(text: string, extra: { attachments?: { name: string; data: string }[]; contextFrom?: string } = {}) {
    const payload = { goal: text, ...(extra.attachments ? { attachments: extra.attachments } : {}), ...(extra.contextFrom ? { contextFrom: extra.contextFrom } : {}),
      ...(options.runnerQuality && { quality: options.runnerQuality }) }
    const serialized = JSON.stringify(payload)
    if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
    const next = await post<{ id: string }>('missions', payload, { 'Idempotency-Key': requestKey.current.key })
    requestKey.current = null
    options.openChat(next.id)
  }
  async function continueIn(target: RouteTarget, text: string, kind: 'continue' | 'answer') {
    const message = await post<{ id: string }>('missions/' + target.id + '/messages', { text }, { 'Idempotency-Key': keyFor('message', target.id, text) })
    forget('message', target.id, text)
    setRouted(kind === 'continue' ? { kind, missionId: target.id, messageId: message.id, title: target.title }
      : { kind, missionId: target.id, messageId: message.id, title: target.title })
    options.openChat(target.id)
  }
  /** Aplica el cambio a la rutina (vista previa y guardado). Si no se puede preparar, abre su formulario. */
  async function changeRoutine(target: RouteTarget, text: string) {
    const previous = options.routineInput?.(target.id)
    if (!previous) return false
    let next: RoutineInput
    try { next = await post<RoutineInput>('routines/' + target.id + '/preview', { text }) }
    catch (reason) {
      if (!(reason instanceof RequestError) || ![409, 422, 503].includes(reason.status)) throw reason
      options.editRoutine?.(target.id)
      throw new Error((reason.status === 422 ? reason.message : 'No he podido preparar ese cambio.') + ' Puedes cambiarla aquí.')
    }
    await request('routines/' + target.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) })
    routineUndo.current = { ruleId: target.id, previous }
    setRouted({ kind: 'routine', ruleId: target.id, title: target.title, text })
    await options.refetchRoutines()
    return true
  }
  /**
   * P15 · Inicio con `router.live`: el enrutador decide si sigue en algo que ya existe. Devuelve 'done' si lo aplicó,
   * 'keep' si espera a que elijas (hoja) y, si es nueva, la misión anterior que aporta contexto.
   */
  async function routeHome(text: string): Promise<'done' | 'keep' | { contextFrom?: string }> {
    let reply: RouteReply
    try { reply = await post<RouteReply>('route', { text }, { 'Idempotency-Key': keyFor('route', text) }) }
    catch { return {} } // El enrutador nunca bloquea el envío.
    forget('route', text)
    if (!reply.apply) return {}
    const decision = reply.decision, targets = reply.targets ?? []
    const target = 'id' in decision ? targets.find(t => t.id === decision.id) : undefined
    if ((decision.kind === 'continue' || decision.kind === 'answer_pending') && target?.kind === 'mission') {
      await continueIn(target, text, decision.kind === 'continue' ? 'continue' : 'answer')
      return 'done'
    }
    if (decision.kind === 'routine_edit' && target?.kind === 'routine' && await changeRoutine(target, text)) return 'done'
    if (decision.kind === 'ask' && targets.length) { setRouted({ kind: 'ask', text, options: targets }); return 'keep' }
    return decision.kind === 'new' && decision.contextFrom ? { contextFrom: decision.contextFrom } : {}
  }
  /** Hoja de duda: lo que elijas manda. */
  function choose(target: RouteTarget | 'new') {
    const current = routed
    if (current?.kind !== 'ask') return
    void perform(async () => {
      if (target === 'new') await createMission(current.text)
      else if (target.kind === 'mission') await continueIn(target, current.text, 'continue')
      else if (!await changeRoutine(target, current.text)) await createMission(current.text)
      if (target === 'new') setRouted(undefined)
      options.setDraft(value => value.trim() === current.text ? '' : value)
      options.onSent()
    })
  }
  /** «Es otra cosa»: el mensaje pasa a una misión nueva; la rutina vuelve a como estaba. */
  function elsewhere() {
    const current = routed
    if (current?.kind !== 'continue' && current?.kind !== 'routine') return
    void perform(async () => {
      if (current.kind === 'continue') {
        const moved = await post<{ retracted: boolean; mission: { id: string } }>('missions/' + current.missionId + '/messages/' + current.messageId + '/elsewhere',
          {}, { 'Idempotency-Key': keyFor('elsewhere', current.messageId) })
        setRouted({ kind: 'moved', missionId: moved.mission.id, from: current.title, retracted: moved.retracted })
        options.openChat(moved.mission.id)
        return
      }
      const undo = routineUndo.current
      if (undo?.ruleId === current.ruleId) {
        await request('routines/' + undo.ruleId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(undo.previous) })
        routineUndo.current = undefined
        await options.refetchRoutines()
      }
      setRouted(undefined)
      await createMission(current.text)
    })
  }
  function send(suggestion?: string) {
    const text = (suggestion ?? options.draft).trim() || (options.activeId && options.files?.length ? 'Adjunto el documento.' : '')
    if (!text || busy) return
    const active = options.missions.find(mission => mission.id === options.activeId)
    // La siguiente acción retira el chip. Con la hoja abierta, volver a enviar lo mismo es «Nueva misión» (desempate).
    const tieBreak = routed?.kind === 'ask' && routed.text === text
    if (routed) setRouted(undefined)
    void perform(async () => {
      if (options.activeId && !active) throw new Error('Espera a que se abra este encargo antes de responder.')
      if (active?.readOnly) throw new Error('Esta misión anterior es de solo lectura.')
      if (!navigator.onLine) {
        if (!options.runner || options.routine || active && !active.f1) throw new Error('Tu mensaje está guardado aquí. Envíalo al recuperar la conexión.')
        const attachments = options.files?.length ? await Promise.all(options.files.map(encodeFile)) : undefined
        await queueMessage(sessionUserKey(), { clientId: crypto.randomUUID(), at: Date.now(),
          path: active ? 'missions/' + active.id + '/messages' : 'missions',
          body: active ? { text, ...(attachments ? { attachments } : {}) } : { goal: text, ...(attachments ? { attachments } : {}), ...(options.runnerQuality ? { quality: options.runnerQuality } : {}) } })
        options.setDraft(''); options.onSent()
        return
      }
      if (options.routine) await saveRoutine({ text })
      else if (active) {
        const attachments = options.files?.length ? await Promise.all(options.files.map(encodeFile)) : undefined
        const payload = {
          text: !suggestion && options.planContext ? options.planContext + '\n' + text : text,
          ...(attachments ? { attachments } : {}),
        }
        const serialized = JSON.stringify([active.id, payload])
        if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
        await post('missions/' + active.id + (active.f1 ? '/messages' : '/chat'), payload, { 'Idempotency-Key': requestKey.current.key })
        requestKey.current = null
        if (options.runner && !active.runner) await options.refetchMission(active.id)
      } else if (options.runner) {
        const attachments = options.files?.length ? await Promise.all(options.files.map(encodeFile)) : undefined
        // P15: con adjuntos o en el desempate de la hoja no se enruta; siempre misión nueva.
        const routedTo = options.routerLive && !attachments && !suggestion && !tieBreak ? await routeHome(text) : {}
        if (routedTo === 'keep') return
        if (routedTo !== 'done') await createMission(text, { attachments, contextFrom: routedTo.contextFrom })
      } else {
        let browserUrl: string | undefined
        if (options.browser) {
          browserUrl = text.match(/https:\/\/[^\s<>]+/)?.[0].replace(/[.,;]+$/, '')
          if (!browserUrl) throw new Error('Pega la dirección de la página que quieres que abra, por ejemplo https://ejemplo.com.')
        }
        const attachments = options.files?.length ? await Promise.all(options.files.map(encodeFile)) : undefined
        const payload = { goal: text, ...(options.project ? { project: 'web' } : {}),
          ...(options.design ? { design: true } : {}), ...(browserUrl ? { browserUrl } : {}), ...(attachments ? { attachments } : {}) }
        const serialized = JSON.stringify(payload)
        if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
        const next = await post<{ id: string }>('missions', payload, { 'Idempotency-Key': requestKey.current.key })
        requestKey.current = null
        options.openChat(next.id)
      }
      if (!suggestion) options.setDraft(current => current.trim() === text ? '' : current)
      options.onSent()
    })
  }
  function outputAction(missionId: string, outputId: string, { action, payload, requiresApproval }: OutputAction) {
    if (missionId !== options.activeId) return
    void perform(async () => {
      const text = 'Desde la tarjeta ' + outputId + ' solicito: ' + action + '.\n' +
        (requiresApproval ? 'Prepara la acción concreta y pídeme aprobación antes de ejecutarla.\n' : '') +
        (payload === undefined || action === 'open_as_sheet' ? '' : 'Datos: ' + JSON.stringify(payload))
      await post('missions/' + missionId + '/messages', { text }, { 'Idempotency-Key': crypto.randomUUID() })
      options.onSent()
    })
  }
  function planStep(id: string, action: 'skip' | 'stop') {
    if (!options.activeId) return
    void perform(() => post('missions/' + options.activeId + '/steps/' + encodeURIComponent(id) + '/' + action,
      {}, { 'Idempotency-Key': crypto.randomUUID() }))
  }
  async function resolvePending(work: () => Promise<unknown>) {
    try { await work() }
    catch (reason) {
      if (!(reason instanceof RequestError) || reason.status !== 409) throw reason
      await options.refresh()
      throw new Error('La solicitud ha cambiado. Revisa lo que queda pendiente antes de intentarlo de nuevo.')
    }
  }
  async function resolveLegacy(id: string, version: number, choice: 'approve' | 'reject') {
    const until = Date.now() + 90_000
    for (;;) {
      try {
        return await post('decisions/' + encodeURIComponent(id) + '/resolve', { choice, version })
      } catch (reason) {
        if (!(reason instanceof RequestError) || reason.status !== 423 || Date.now() >= until) throw reason
        await new Promise(resolve => setTimeout(resolve, 1500))
      }
    }
  }
  const resolve = (decision: Mission['decisions'][number], choice: 'approve' | 'reject') => void perform(() => resolvePending(async () => {
    await resolveLegacy(decision.id, decision.version, choice)
    if (options.runner) await options.refresh()
  }))
  const resolveAttention = (id: string, choice: string, edit?: string, remember?: boolean) =>
    void perform(() => resolvePending(() => post('attention/' + encodeURIComponent(id) + '/resolve', { choice, edit, remember })))
  const approveConnectors = (decisions: ConnectorDecision[]) => void perform(() => resolvePending(async () => {
    try {
      for (const decision of decisions) {
        const id = encodeURIComponent(decision.id)
        if (decision.kind === 'legacy') await resolveLegacy(decision.id, decision.version, 'approve')
        else await post('attention/' + id + '/resolve', { choice: 'approve' })
      }
    } finally { await options.refresh() }
  }))
  const control = (id: string, action: 'cancel' | 'retry') => void perform(async () => {
    const mission = options.missions.find(m => m.id === id)
    if (mission?.f1) await post('missions/' + id + '/control', { action })
    else {
      await post('missions/' + id + '/' + action, {})
      if (options.runner && !mission?.runner) await options.refetchMission(id)
    }
  })
  const cancel = (id: string) => control(id, 'cancel')
  const retry = (id: string) => control(id, 'retry')
  // P05: una misión del motor anterior (solo lectura) se sigue en una misión nueva con su traspaso escrito.
  const continueAsNew = (id: string) => void perform(async () => {
    options.openChat((await post<{ id: string }>('missions/' + encodeURIComponent(id) + '/continue', {})).id); await options.refresh() })
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => void perform(async () => {
    await post('agenda/' + id + '/email', { choice }); if (options.runner) await options.refetchAgenda()
  })
  const toggle = (id: string, active: boolean) => void perform(async () => {
    await post('automations/' + id + '/state', { active }); if (options.runner) await options.refetchRoutines()
  })
  return { busy, error, setError, perform, send, outputAction, planStep, resolve, resolveAttention, approveConnectors, cancel, retry, continueAsNew, toggle, resolveEmail, routineMissing,
    saveRoutine: (input: RoutineInput, id?: string) => void perform(() => saveRoutine(input, id)),
    routed, choose, elsewhere, dismissRoute: () => setRouted(undefined) }
}
