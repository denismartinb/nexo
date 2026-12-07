import { z } from 'zod'
import { define, json, type ToolContext } from './types.ts'

const id = z.string().regex(/^[\w-]{1,128}$/)
const object = z.record(z.string(), z.unknown())
const version = z.number().int().positive()
const run = async (ctx: ToolContext, name: 'pdf_build' | 'pdf_patch' | 'doc_propose', input: Record<string, unknown>) =>
  ctx.artifactEdit ? json(await ctx.artifactEdit({ name, input }))
    : { error: true, text: 'La edición de entregables no está disponible.' }

export const pdfBuild = define({ spec: object, title: z.string().trim().min(1).max(240), missionId: id.optional() },
  'Crea un PDF estructurado para la misión actual.', () => 'Preparando el PDF',
  (ctx, input) => run(ctx, 'pdf_build', input))
export const pdfPatch = define({ artifactId: id, blockId: id, block: object, version, summary: z.string().trim().max(240).optional() },
  'Actualiza un bloque de la versión indicada de un PDF.', () => 'Actualizando el PDF',
  (ctx, input) => run(ctx, 'pdf_patch', input))
export const docPropose = define({ artifactId: id, changes: z.array(z.strictObject({
  from: z.number().int().nonnegative(), to: z.number().int().nonnegative(), insert: z.string().max(50_000),
})).min(1).max(100), summary: z.string().trim().min(1).max(240), version },
  'Propone cambios al documento para que el usuario los acepte; no los aplica.', () => 'Preparando una propuesta',
  (ctx, input) => run(ctx, 'doc_propose', input))
