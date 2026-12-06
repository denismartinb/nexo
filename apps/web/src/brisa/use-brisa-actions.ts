import { useRef, useState } from 'react'
import { post, RequestError } from '../client'
import type { Mission, ModelCatalog } from '../mission-types'

type Options = {
  missions: Mission[]; models?: ModelCatalog; quality: string; draft: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  refresh: () => Promise<unknown>; openChat: (id?: string) => void;
  activeId?: string; onSent: () => void; project: boolean; browser: boolean; design: boolean; routine: boolean; provider: string;
  files?: File[];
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
    try { await work(); await options.refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No he podido completar la operación.') }
    finally { inFlight.current = false; setBusy(false) }
  }
  function send() {
    const text = options.draft.trim()
    if (!text || busy) return
    const active = options.missions.find(mission => mission.id === options.activeId)
    void perform(async () => {
      if (options.activeId && !active) throw new Error('Espera a que se abra este encargo antes de responder.')
      if (active) {
        await post<Mission>('missions/' + active.id + '/chat', { text })
      } else if (options.routine) {
        const payload = JSON.stringify({ text })
        if (requestKey.current?.payload !== payload) requestKey.current = { payload, key: crypto.randomUUID() }
        try {
          const next = await post<Mission>('routines', { text }, { 'Idempotency-Key': requestKey.current.key })
          requestKey.current = null
          options.openChat(next.id)
        } catch (error) {
          if (!(error instanceof RequestError) || error.status !== 404) throw error
          setRoutineMissing(true)
          throw new Error('La creación de rutinas no está disponible. Conservé tu petición.')
        }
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
          if (!browserUrl) throw new Error('Incluye la URL https:// de la web para que pueda abrirla.')
        }
        const attachments = options.files?.length ? await Promise.all(options.files.map(encodeFile)) : undefined
        const payload = { goal: text, model, ...(options.project || attachments ? { project: 'web' } : {}),
          ...(options.design ? { design: true } : {}), ...(browserUrl ? { browserUrl } : {}), ...(attachments ? { attachments } : {}) }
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
  const resolve = (decision: Mission['decisions'][number], choice: 'approve' | 'reject') =>
    void perform(() => post('decisions/' + decision.id + '/resolve', { choice, version: decision.version }))
  const cancel = (id: string) => void perform(() => post('missions/' + id + '/cancel', {}))
  const retry = (id: string) => void perform(() => post('missions/' + id + '/retry', {}))
  const resolveEmail = (id: string, choice: 'approve' | 'reject') => void perform(() => post('agenda/' + id + '/email', { choice }))
  const toggle = (id: string, active: boolean) => void perform(() => post('automations/' + id + '/state', { active }))
  return { busy, error, setError, perform, send, resolve, cancel, retry, toggle, resolveEmail, routineMissing }
}
