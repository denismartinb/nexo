// P05 · Navegador sin URL inicial. Con el Runner por defecto el agente abre el navegador cuando lo necesita: la primera
// web a la que va (navigate o una pestaña nueva con dirección) es la que lo abre; después puede ir a otras.
import { browserUrl, type fullAgentAction } from './browser.ts'
import type { z } from 'zod'

type Action = z.infer<typeof fullAgentAction>

export function firstBrowserUrl(action?: Action): { url: string } | { refusal: string } {
  const first = action?.kind === 'navigate' ? action.url : action?.kind === 'tabs' ? action.url : undefined
  if (!first) return { refusal: 'El navegador está cerrado: ábrelo con action {kind: "navigate", url}.' }
  const parsed = browserUrl.safeParse(first)
  return parsed.success ? { url: parsed.data } : { refusal: 'Solo puedo abrir direcciones HTTPS públicas, sin credenciales.' }
}
