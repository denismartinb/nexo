import { z } from 'zod'
import type { AttentionItem, Usage } from '../../../packages/contracts/src/events.ts'
import type { SearchResult } from '../search.ts'
import type { ProjectTooling } from '../projects.ts'
import type { RunnerStore, ToolResult } from '../store.ts'
import type { LocalRunnerWorkspace } from '../workspace.ts'
import type { DeliverableRef } from '../../../apps/web/src/deliverable-contract.ts'
import type { deliverableToolInput } from '../artifacts/service.ts'

export type DeliverableTool = (input: z.infer<typeof deliverableToolInput>, signal: AbortSignal, remainingCents: number,
  charge: (usage: Usage) => void) => Promise<DeliverableRef>

export type AttentionRequest = Pick<AttentionItem, 'kind' | 'title' | 'options' | 'action' | 'preview' | 'stepId'>
export type ConnectorRequest = { tool?: string; input?: Record<string, unknown> }
export type ConnectorCall = (request: ConnectorRequest) => Promise<{ state?: string } & Record<string, unknown>>
export type BrowserCall = (request: { revision?: number; action?: Record<string, unknown> }) =>
  Promise<{ state?: string } & Record<string, unknown>>
export const artifactToolNames = ['pdf_build', 'pdf_patch', 'doc_propose', 'sheet_apply', 'canvas_patch'] as const
export type ArtifactToolName = typeof artifactToolNames[number]

import type { Seen } from '../extract/evidence.ts'
export type PageRead = { mode: 'off' | 'shadow' | 'on'; page?: { url: string; status: number; title: string; text: string } }
export type ToolContext = {
  store: RunnerStore
  workspace: LocalRunnerWorkspace
  project?: ProjectTooling
  deliverable?: (input: z.infer<typeof deliverableToolInput>) => Promise<DeliverableRef>
  missionId: string
  search(query: string): Promise<SearchResult>
  fetchPage?(url: string, signal: AbortSignal): Promise<unknown>
  /** P09: lectura con JavaScript (bandera `web.render`). Solo `mode: 'on'` trae la página. */
  readPage?(url: string, signal: AbortSignal): Promise<PageRead>
  /** P11: URL normalizada → hora y vía de consulta en esta misión. La rellenan web_fetch y web_search. */
  visited?: Map<string, Seen>
  /** P08 · lo que devolvió cada herramienta (por toolUseId), para que el verificador vea evidencias y no solo resúmenes. */
  toolResults?: Map<string, string>
  /** P11: bandera `extract.matrix`. Encendida ofrece offers_check y los datos estructurados de web_fetch; en sombra solo los mide. */
  offers?: 'off' | 'shadow' | 'on'
  /** P10: bandera `dates.rule`. Encendida: fecha de hoy y regla de fechas en las instrucciones, supuestos en la ficha. */
  dates?: 'off' | 'shadow' | 'on'
  /** Reloj inyectable para pruebas. */
  now?: () => Date
  connector?: ConnectorCall
  browser?: BrowserCall
  artifactEdit?: (request: { name: ArtifactToolName; input: Record<string, unknown> }) => Promise<unknown>
  createRoutine?: (request: { id: string; input: Record<string, unknown> }) => Promise<{ routineId: string; title: string }>
  /** P16 · `email.self`: envía (o en sombra, prepara) el email a la propia persona. Ausente si la bandera está apagada. */
  emailSelf?: (request: { id: string; subject: string; body: string }) => Promise<{ sent: boolean; shadow?: boolean; text: string }>
  /** P17 · `routine.state` encendida y misión de rutina: guarda plan, mediciones e informe en el estado de la rutina. */
  routineRecord?: (request: { plan?: string; measurements?: { name: string; value: number; unit?: string }[]; report: string }) =>
    Promise<{ recorded: boolean; text?: string; planFrozen?: boolean; planKept?: boolean; comparisons?: unknown[] }>
  /** P19 · `measure.pagespeed` encendida: medición real con PageSpeed Insights por el broker. Ausente si está apagada. */
  /** P21: con `apps.publish` encendida la entrega web se verifica como app (almacenamiento y recorrido de uso). */
  apps?: 'off' | 'on'
  /** P22: Nexo Data; el verificador valida `nexo-data.json`. */
  appsData?: 'off' | 'on'
  /** P23: rúbrica de diseño del verificador (sombra o encendida). */
  design?: 'off' | 'shadow' | 'on'
  pagespeed?: (request: { url: string; strategies?: ('mobile' | 'desktop')[] }, signal: AbortSignal) => Promise<import('../pagespeed.ts').PageSpeedResult>
  /** P20 · `github.read` encendida: lectura de un repo por la API (GitHub App de solo lectura). */
  github?: (repo: string) => Promise<import('./github.ts').GitHubRead>
  ask(id: string, item: AttentionRequest): Promise<AttentionItem['resolution']>
  waitUntil?(id: string, input: { nextCheckAt: number; reason: string }): boolean
  addSearchUsage(usage: Usage): void
  signal: AbortSignal
}
export const text = (value: string): ToolResult => ({ text: value })
export const json = (value: unknown): ToolResult => text(JSON.stringify(value))
export const filePath = z.string().trim().min(1).max(500)

export function define<S extends z.ZodRawShape>(
  shape: S, description: string, summary: (input: z.infer<z.ZodObject<S>>) => string,
  run: (ctx: ToolContext, input: z.infer<z.ZodObject<S>>, id: string) => Promise<ToolResult>,
) {
  const input = z.strictObject(shape)
  return { shape, input, description,
    summarize: (raw: unknown) => summary(input.parse(raw)).slice(0, 150),
    execute: (ctx: ToolContext, raw: unknown, id: string) => run(ctx, input.parse(raw), id),
  }
}
