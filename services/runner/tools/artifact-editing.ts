import { z } from 'zod'
import { define, json, type ArtifactToolName, type ToolContext } from './types.ts'
import { canvasPatch, sheetOps } from '../../api/artifacts/editing-schema.ts'

const id = z.string().regex(/^[\w-]{1,128}$/)
const object = z.record(z.string(), z.unknown())
const version = z.number().int().positive()
const run = async (ctx: ToolContext, name: ArtifactToolName, input: Record<string, unknown>) =>
  ctx.artifactEdit ? json(await ctx.artifactEdit({ name, input }))
    : { error: true, text: 'La edición de entregables no está disponible.' }

export const pdfBuild = define({ spec: object, title: z.string().trim().min(1).max(240), missionId: id.optional() },
  'Crea un PDF estructurado para la misión actual.', () => 'Preparando el PDF',
  (ctx, input) => run(ctx, 'pdf_build', input))
export const pdfPatch = define({ artifactId: id, blockId: id, block: object, version, summary: z.string().trim().max(240).optional() },
  'Actualiza un bloque de la versión indicada de un PDF.', () => 'Actualizando el PDF',
  (ctx, input) => run(ctx, 'pdf_patch', input))
export const docPropose = define({ artifactId: id, changes: z.array(z.strictObject({
  from: z.number().int().nonnegative(), to: z.number().int().nonnegative(), insert: z.string().max(40_000),
})).min(1).max(50), summary: z.string().trim().min(1).max(240), version },
  'Propone cambios al documento para que el usuario los acepte; no los aplica.', () => 'Preparando una propuesta',
  (ctx, input) => run(ctx, 'doc_propose', input))

export const sheetApply = define({ artifactId: id, version, summary: z.string().trim().min(1).max(500), ops: sheetOps },
  'Edita una hoja usando operaciones sobre la versión indicada.', () => 'Actualizando la hoja',
  (ctx, input) => run(ctx, 'sheet_apply', input))

export const canvasPatchApply = define({ ...canvasPatch.shape, artifactId: id, version },
  'Edita un lienzo. Para proponer variantes, añade marcos con variantOf y sus capas; no sustituyas el original.',
  () => 'Actualizando el lienzo', (ctx, input) => run(ctx, 'canvas_patch', input))
