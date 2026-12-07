import { useRef, useState } from 'react'
import { post, request, RequestError, sessionUserKey } from '../client'
import { queueMessage } from './offline-store'
import type { Mission } from '../mission-types'
import type { OutputAction } from '../outputs/types'
import type { ConnectorDecision } from '../ui/MissionBlock'
import type { EditableRoutine, RoutineInput } from '../ui/RoutineForm'

type Options = {
  missions: Mission[]; draft: string; runner: boolean; runnerQuality?: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  refresh: () => Promise<unknown>; openChat: (id?: string) => void;
  refetchMission: (id: string) => Promise<unknown>;
  refetchRoutines: () => Promise<unknown>; refetchAgenda: () => Promise<unknown>;
  activeId?: string; onSent: () => void; project: boolean; browser: boolean; design: boolean; routine: boolean;
  files?: File[]; planContext?: string;
  onRoutine: (rule?: EditableRoutine) => void;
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
  function send(suggestion?: string) {
    const text = (suggestion ?? options.draft).trim() || (options.activeId && options.files?.length ? 'Adjunto el documento.' : '')
    if (!text || busy) return
    const active = options.missions.find(mission => mission.id === options.activeId)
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
        const payload = { goal: text, ...(attachments ? { attachments } : {}),
          ...(options.runnerQuality && options.runnerQuality !== 'equilibrada' && { quality: options.runnerQuality }) }
        const serialized = JSON.stringify(payload)
        if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
        const next = await post<{ id: string }>('missions', payload, { 'Idempotency-Key': requestKey.current.key })
        requestKey.current = null
        options.openChat(next.id)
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
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => void perform(async () => {
    await post('agenda/' + id + '/email', { choice }); if (options.runner) await options.refetchAgenda()
  })
  const toggle = (id: string, active: boolean) => void perform(async () => {
    await post('automations/' + id + '/state', { active }); if (options.runner) await options.refetchRoutines()
  })
  return { busy, error, setError, perform, send, outputAction, planStep, resolve, resolveAttention, approveConnectors, cancel, retry, toggle, resolveEmail, routineMissing,
    saveRoutine: (input: RoutineInput, id?: string) => void perform(() => saveRoutine(input, id)) }
}
