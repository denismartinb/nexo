import { useRef, useState } from 'react'
import { post, request, RequestError } from '../client'
import type { Mission, ModelCatalog } from '../mission-types'
import type { EditableRoutine, RoutineInput } from '../ui/RoutineForm'

type Options = {
  missions: Mission[]; draft: string; quality?: string; runner: boolean; runnerQuality?: string; models?: ModelCatalog;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  refresh: () => Promise<unknown>; openChat: (id?: string) => void;
  refetchMission: (id: string) => Promise<unknown>;
  refetchRoutines: () => Promise<unknown>; refetchAgenda: () => Promise<unknown>;
  activeId?: string; onSent: () => void; project: boolean; browser: boolean; design: boolean; routine: boolean; provider: string;
  files?: File[];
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
  function send() {
    const text = options.draft.trim()
    if (!text || busy) return
    const active = options.missions.find(mission => mission.id === options.activeId)
    void perform(async () => {
      if (options.activeId && !active) throw new Error('Espera a que se abra este encargo antes de responder.')
      if (active?.readOnly) throw new Error('Esta misión anterior es de solo lectura.')
      if (options.routine) await saveRoutine({ text })
      else if (active) {
        await post('missions/' + active.id + (active.f1 ? '/messages' : '/chat'), { text })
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
        const available = options.models?.models.filter(model => model.available) ?? []
        if (options.browser && options.provider === 'claude') throw new Error('Para operar en una web, elige los modelos del proyecto en Ajustes.')
        const connected = options.browser ? undefined : available.find(model => model.provider === 'claude')
        const projectModels = available.filter(model => model.provider !== 'claude')
        const projectDefault = projectModels.find(model => model.id === options.models?.default)?.id ?? projectModels[0]?.id
        const projectModel = options.quality === 'fast' ? projectModels.find(model => model.id.includes('flash'))?.id ?? projectDefault
          : (options.quality === 'maximum' ? projectModels.find(model => model.id.includes('opus'))?.id : undefined) ?? projectDefault
        const model = options.provider === 'claude' ? connected?.id : options.provider === 'project' ? projectModel : connected?.id ?? projectModel
        if (!model) throw new Error('Todavía estoy preparando la conexión. Vuelve a intentarlo en un momento.')
        let browserUrl: string | undefined
        if (options.browser) {
          browserUrl = text.match(/https:\/\/[^\s<>]+/)?.[0].replace(/[.,;]+$/, '')
          if (!browserUrl) throw new Error('Pega la dirección de la página que quieres que abra, por ejemplo https://ejemplo.com.')
        }
        const attachments = options.files?.length ? await Promise.all(options.files.map(encodeFile)) : undefined
        const payload = { goal: text, model, ...(options.project || attachments ? { project: 'web' } : {}),
          ...(options.design ? { design: true } : {}), ...(browserUrl ? { browserUrl } : {}), ...(attachments ? { attachments } : {}) }
        const serialized = JSON.stringify(payload)
        if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
        const next = await post<{ id: string }>('missions', payload, { 'Idempotency-Key': requestKey.current.key })
        requestKey.current = null
        options.openChat(next.id)
      }
      options.setDraft(current => current.trim() === text ? '' : current)
      options.onSent()
    })
  }
  const resolve = (decision: Mission['decisions'][number], choice: 'approve' | 'reject') => void perform(async () => {
    await post('decisions/' + decision.id + '/resolve', { choice, version: decision.version })
    if (options.runner && options.activeId) await options.refetchMission(options.activeId)
  })
  const resolveAttention = (id: string, choice: string, edit?: string, remember?: boolean) =>
    void perform(() => post('attention/' + encodeURIComponent(id) + '/resolve', { choice, edit, remember }))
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
  return { busy, error, setError, perform, send, resolve, resolveAttention, cancel, retry, toggle, resolveEmail, routineMissing,
    saveRoutine: (input: RoutineInput, id?: string) => void perform(() => saveRoutine(input, id)) }
}
