import { once } from '../effects.ts'
import { decide } from '../policy.ts'
import type { ToolResult } from '../store.ts'
import { artifact } from './artifact.ts'
import { deliverableToolInput } from '../artifacts/service.ts'
import { askUser } from './ask.ts'
import { listFiles, readFile, writeFile } from './files.ts'
import { plan } from './plan.ts'
import { webSearch } from './search.ts'
import { shell } from './shell.ts'
import { status } from './status.ts'
import { define, json, type ToolContext } from './types.ts'
import { webFetch } from './web-fetch.ts'

const deliverable = define(deliverableToolInput.shape,
  'Genera un documento, tabla, gráfico o presentación; para corregir, indica el id del entregable.',
  ({ kind }) => 'Generando: ' + kind,
  async (ctx, input) => ctx.deliverable ? json({ artifact: await ctx.deliverable(input) })
    : { error: true, text: 'La generación de entregables no está habilitada.' })

export const definitions = {
  status_set: status, plan_update: plan, web_search: webSearch, web_fetch: webFetch,
  files_read: readFile, files_write: writeFile, files_list: listFiles, shell,
  artifact_save: artifact, artifact_generate: deliverable, ask_user: askUser,
}
export type ToolName = keyof typeof definitions
const durable = new Set<ToolName>(['files_write', 'shell', 'artifact_save', 'artifact_generate'])

export function toolName(key: string): key is ToolName { return Object.hasOwn(definitions, key) }

export async function executeTool(ctx: ToolContext, key: ToolName, id: string, input: unknown, allowShell = false): Promise<ToolResult> {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id) || decide(key, { allowShell }).decision !== 'allow') {
    return { error: true, text: 'La herramienta no está disponible para esta misión.' }
  }
  const definition = definitions[key]
  if (!definition.input.safeParse(input).success) return { error: true, text: 'Revisa los datos enviados a la herramienta.' }
  async function action() {
    const summary = definition.summarize(input)
    await ctx.store.emit({ type: 'tool.started', tool: key, toolUseId: id, summary })
    let result: ToolResult
    try { result = await definition.execute(ctx, input, id) }
    catch { result = { error: true, text: 'No he podido completar este paso. Prueba otra opción.' } }
    await ctx.store.emit({ type: 'tool.completed', tool: key, toolUseId: id, ok: !result.error, summary })
    return result
  }
  return durable.has(key) ? once(ctx.store, id, action) : action()
}
