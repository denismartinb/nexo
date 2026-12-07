import { Problem } from './mission.ts'

export type ArtifactToolName = 'pdf_build' | 'pdf_patch' | 'doc_propose'

export async function executeArtifactTool(_artifacts: unknown, _name: ArtifactToolName, _input: unknown): Promise<unknown> {
  throw new Problem(503, 'La edición de entregables todavía no está disponible.')
}
