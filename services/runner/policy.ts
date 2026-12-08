import type { Risk } from '../../packages/contracts/src/events.ts'

const risks: Record<string, readonly Risk[]> = {
  status_set: [], plan_update: [], web_search: [], web_fetch: [], files_read: [], files_write: [],
  files_list: [], shell: [], artifact_save: [], artifact_generate: [], ask_user: [], Agent: [], scripted_send: ['send'],
  connector_list: [], connector_call: [], browser_step: [],
  set_display: [], plan_set: [], line_update: [], report_progress: [], suggest: [], show: [],
  pdf_build: [], pdf_patch: [], doc_propose: [], sheet_apply: [], canvas_patch: [],
  ficha_propose: [], section_update: [], offers_check: [], assumption_set: [], milestone: [], wait_until: [], propose_routine: [],
  // P16: sin riesgo «send»: el destinatario lo fija el servidor y solo puede ser la propia persona.
  email_self: [],
  // P17: escribe solo en el estado de su propia rutina.
  routine_record: [],
  // P19: solo lee (PageSpeed abre la web pública desde Google).
  pagespeed: [],
  // P20: solo lectura; el token de GitHub se pide solo con permisos de lectura.
  github_repo: [],
}
const alwaysAsk = new Set<Risk>(['money', 'send', 'publish', 'delete', 'credentials'])

export function decide(tool: string, settings: { allowShell?: boolean; scripted?: boolean } = {}) {
  if (!Object.hasOwn(risks, tool) || (tool === 'shell' && !settings.allowShell) ||
    (tool === 'scripted_send' && !settings.scripted)) return { decision: 'deny' } as const
  const toolRisks = risks[tool]
  if (toolRisks.some(risk => alwaysAsk.has(risk))) return { decision: 'ask', risks: [...toolRisks] } as const
  return { decision: 'allow' } as const
}
