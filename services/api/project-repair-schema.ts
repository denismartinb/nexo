import { z } from 'zod'
import { projectCheck, projectChecks } from './browser.ts'
import { workspacePath } from './workspace.ts'

export const projectFileEntry = z.object({ path: workspacePath.max(110), purpose: z.string().trim().min(1).max(300) }).strict()
export const repairDiagnosis = z.object({
  cause: z.enum(['source', 'expectation', 'integration']),
  instruction: z.string().trim().min(1).max(1500),
  paths: z.array(workspacePath).max(12),
  add: z.array(projectFileEntry).max(10).optional(),
  testEdits: z.array(z.object({
    before: z.string().min(1).max(500), after: z.string().max(500), occurrences: z.number().int().min(1).max(24),
  }).strict()).min(1).max(8).optional(),
  checkEdits: z.array(z.object({
    index: z.number().int().min(0).max(5), replacement: projectCheck, reason: z.string().trim().min(10).max(350),
  }).strict()).min(1).max(6).optional(),
}).strict()

function vertexSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _version, pattern: _pattern, minLength: _minLength, maxLength: _maxLength, properties, items, anyOf, const: constant, ...supported } = schema
  return {
    ...supported,
    ...(constant === undefined ? {} : { enum: [constant] }),
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, vertexSchema(value)])) } : {}),
    ...(items ? { items: vertexSchema(items as Record<string, unknown>) } : {}),
    ...(Array.isArray(anyOf) ? { anyOf: anyOf.map(vertexSchema) } : {}),
  }
}
export const repairResponseSchema = vertexSchema(z.toJSONSchema(repairDiagnosis))
export const checksResponseSchema = vertexSchema(z.toJSONSchema(projectChecks))
