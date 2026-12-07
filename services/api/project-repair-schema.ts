import { z } from 'zod'
import { workspacePath } from './workspace.ts'

export const projectFileEntry = z.object({ path: workspacePath.max(110), purpose: z.string().trim().min(1).max(1200) }).strict()
export const repairDiagnosis = z.object({
  cause: z.enum(['source', 'expectation', 'integration']),
  instruction: z.string().trim().min(1).max(1500),
  paths: z.array(workspacePath).min(1).max(12),
  add: z.array(projectFileEntry).max(10).optional(),
  testEdits: z.array(z.object({
    before: z.string().min(1).max(500), after: z.string().max(500), occurrences: z.number().int().min(1).max(24),
  }).strict()).min(1).max(8).optional(),
}).strict()

function vertexSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _version, pattern: _pattern, minLength: _minLength, maxLength: _maxLength, properties, items, ...supported } = schema
  return {
    ...supported,
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, vertexSchema(value)])) } : {}),
    ...(items ? { items: vertexSchema(items as Record<string, unknown>) } : {}),
  }
}
export const repairResponseSchema = vertexSchema(z.toJSONSchema(repairDiagnosis))
