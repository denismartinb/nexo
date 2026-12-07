import { useRef, useState } from 'react'
import { post, request, RequestError } from '../client'
import type { Mission, ModelCatalog } from '../mission-types'
import type { Rule } from '../live-automations'

export type SavedRoutine = Rule & { editable?: boolean }

type Options = {
  missions: Mission[]; models?: ModelCatalog; quality: string; draft: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  refresh: () => Promise<unknown>; openChat: (id?: string) => void;
  activeId?: string; onSent: () => void; project: boolean; browser: boolean; design: boolean; provider: string; routine: boolean;
  onRoutine: (rule?: SavedRoutine | { id: string }) => void;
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
    try { await work(); await options.refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No he podido completar la operación.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  async function saveRoutine(text: string, editId?: string) {
    const payload = JSON.stringify({ text })
    if (requestKey.current?.payload !== payload) requestKey.current = { payload, key: crypto.randomUUID() }
    try {
      const next = editId ? await request<SavedRoutine>('routines/' + editId, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: payload,
      }) : await post<Mission | SavedRoutine | { id: string }>('routines', { text }, { 'Idempotency-Key': requestKey.current.key })
      requestKey.current = null
      if ('state' in next) { options.onRoutine(); options.openChat(next.id) }
      else options.onRoutine(next)
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 404 || editId) throw error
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
      if (options.routine) await saveRoutine(text)
      else if (active) {
        const question = active.decisions.find(decision => decision.question && !decision.choice)
        if (question) await sendAnswer(active.id, question, text)
        else await post<Mission>('missions/' + active.id + '/chat', { text })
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
        const payload = { goal: text, model, ...(options.project ? { project: 'web' } : {}), ...(options.design ? { design: true } : {}), ...(browserUrl ? { browserUrl } : {}) }
        const serialized = JSON.stringify(payload)
        if (requestKey.current?.payload !== serialized) requestKey.current = { payload: serialized, key: crypto.randomUUID() }
        const next = await post<Mission>('missions', payload, { 'Idempotency-Key': requestKey.current!.key })
        requestKey.current = null
        options.openChat(next.id)
      }
      options.setDraft(current => current.trim() === text ? '' : current)
      options.onSent()
    })
  }
  async function resolvePending(work: () => Promise<unknown>) {
    try { await work() }
    catch (reason) {
      if (!(reason instanceof RequestError) || reason.status !== 409) throw reason
      await options.refresh()
      throw new Error('La solicitud ha cambiado. Revisa lo que queda pendiente antes de intentarlo de nuevo.')
    }
  }
  const resolve = (decision: Mission['decisions'][number], choice: 'approve' | 'reject') =>
    void perform(() => resolvePending(async () => {
      await post('decisions/' + decision.id + '/resolve', { choice, version: decision.version })
    }))
  const sendAnswer = (missionId: string, decision: Mission['decisions'][number], text: string) =>
    resolvePending(async () => {
      try { await post<Mission>('missions/' + missionId + '/chat', { text, answer: { id: decision.id, version: decision.version } }) }
      catch (error) {
        if (error instanceof RequestError && error.status === 409) throw error
        throw new Error('No he podido enviar tu respuesta. Inténtalo de nuevo.')
      }
    })
  const answer = (missionId: string, decision: Mission['decisions'][number], text: string) =>
    void perform(() => sendAnswer(missionId, decision, text))
  const cancel = (id: string) => void perform(() => post('missions/' + id + '/cancel', {}))
  const retry = (id: string) => void perform(() => post('missions/' + id + '/retry', {}))
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => void perform(() => post('agenda/' + id + '/email', { choice }))
  const toggle = (id: string, active: boolean) => void perform(() => post('automations/' + id + '/state', { active }))
  return { busy, error, setError, perform, send, resolve, answer, cancel, retry, toggle, resolveEmail, routineMissing,
    saveRoutine: (text: string, id?: string) => void perform(() => saveRoutine(text, id)) }
}
