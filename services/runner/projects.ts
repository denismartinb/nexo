import { access } from 'node:fs/promises'
import type { RunnerWorkspace } from './workspace.ts'
import type { Artifact } from '../../packages/contracts/src/events.ts'

type Screenshots = { desktop: string; mobile: string; desktopDark?: string; mobileDark?: string }
export type ProjectVerification = {
  cwd: string; template: 'web' | 'static'; title: string
  /** P21: verificar como app con datos (política publicada, recorrido de uso). */
  app?: boolean
  /** P22: valida `nexo-data.json` si existe. */
  data?: boolean
  /** P23: rúbrica de diseño en sombra o encendida. */
  design?: 'shadow' | 'on'
  review(input: { round: number; screenshots: Screenshots; checklist: readonly string[] }): Promise<string[]>
  revise(input: { round: number; problems: string[]; screenshots?: Screenshots }): Promise<void | 'applied' | 'incomplete'>
}
type Verified = { ok: true; artifact: Awaited<ReturnType<RunnerWorkspace['uploadArtifact']>>; committed?: Artifact } | { ok: false; problems: string[]; reason?: 'revision_incomplete' }

export type ProjectTooling = {
  instructions: string
  verify(options: Pick<ProjectVerification, 'cwd' | 'template' | 'title' | 'app' | 'data' | 'design'>, signal?: AbortSignal): Promise<Verified>
}

export async function prepareProjectTools(workspace: RunnerWorkspace, callbacks: Pick<ProjectVerification, 'review' | 'revise'>,
  entry?: URL): Promise<ProjectTooling | undefined> {
  const plugin = await loadProjectTools(entry)
  if (plugin) return { instructions: plugin.instructions, verify: options => plugin.verify(workspace, { ...options, ...callbacks }) }
}

export async function loadProjectTools(entry = new URL('./verify-project.ts', import.meta.url)) {
  try { await access(entry) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
  const plugin = await import(entry.href) as {
    designPrompt(): Promise<string>
    verifyProject(workspace: RunnerWorkspace, options: ProjectVerification): Promise<Verified>
  }
  return {
    instructions: await plugin.designPrompt(),
    verify(workspace: RunnerWorkspace, options: ProjectVerification) { return plugin.verifyProject(workspace, options) },
  }
}
