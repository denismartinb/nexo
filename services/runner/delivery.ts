import { resolve } from 'node:path'
import { projectBuildWorkspace } from '../projects/runner.ts'
import type { DeliverableDraft } from '../../apps/web/src/deliverable-contract.ts'
import { uploadDeliverable } from './artifacts/convert.ts'
import { generateDeliverable } from './artifacts/model.ts'
import type { HttpRunnerObjects } from './objects.ts'
import type { ProjectTooling } from './projects.ts'
import { RunnerHttpError, type HttpRunnerStore, type RunnerHttp } from './remote.ts'
import { modelRequests, type Block, type ModelReply, type ModelRoute } from './delivery-model.ts'
import { reviseProject } from './revision-edits.ts'
import type { DeliverableTool } from './tools/types.ts'
import { designPrompt, verifyProject } from './verify-project.ts'
import { LocalRunnerWorkspace } from './workspace.ts'
import { projectScreenshot, visionTiles } from './vision.ts'
import { modelJsonShape, parseReviewProblems } from './model-json.ts'

export async function deliveryTools(options: { root: string; caFile?: string; objects: HttpRunnerObjects; remote: RunnerHttp; store: HttpRunnerStore }) {
  const { root, caFile, objects, remote, store } = options
  const request = modelRequests(remote, store)
  let lastReply: ModelReply | undefined
  async function send(route: ModelRoute, system: string, content: Block[], signal?: AbortSignal) {
    lastReply = undefined
    lastReply = await request(route, system, content, signal)
    return lastReply
  }
  async function ask(route: ModelRoute, system: string, content: Block[], signal?: AbortSignal) {
    const reply = await send(route, system, content, signal)
    if (reply.stopReason !== 'end_turn') throw new Error('El modelo no terminó la entrega.')
    return reply.text
  }
  const instructions = await designPrompt()
  const rounds = new Map<string, number>()
  const pending = new Map<string, Promise<void>>()
  const project: ProjectTooling = { instructions, async verify(input, signal) {
    const key = resolve(root, input.cwd)
    const previous = pending.get(key)
    const done = Promise.withResolvers<void>()
    pending.set(key, done.promise)
    await previous
    let stage = 'checks'
    let reviewResponse = ''
    try {
    signal?.throwIfAborted()
    const used = rounds.get(key) ?? 0
    if (used >= 3) throw new Error('No quedan rondas de verificación para este proyecto.')
    let committed
    const workspace = new LocalRunnerWorkspace({ root, caFile, uploader: async (path, meta) => {
      stage = 'upload'
      signal?.throwIfAborted()
      const delivery = await objects.delivery(path, meta, signal)
      committed = delivery.artifact
      return delivery
    } })
    async function screenshots(paths?: { desktop: string; mobile: string; desktopDark?: string; mobileDark?: string }): Promise<Block[]> {
      if (!paths) return []
      const blocks: Block[] = []
      let encodedBytes = 0
      const views = [['Escritorio', paths.desktop], ['Móvil', paths.mobile],
        ...(paths.desktopDark ? [['Escritorio en oscuro', paths.desktopDark]] : []), ...(paths.mobileDark ? [['Móvil en oscuro', paths.mobileDark]] : [])]
      for (const [label, path] of views) {
        const bytes = await workspace.readFile(path)
        // En oscuro basta con la parte de arriba: juzga el modo, no repite la página entera (coste e imagen máxima).
        for (const tile of label.endsWith('oscuro') ? visionTiles(bytes).slice(0, 1) : visionTiles(bytes)) {
          encodedBytes += tile.data.length
          if (encodedBytes > 10 * 1024 * 1024) throw new Error('Capturas demasiado grandes para revisar.')
          blocks.push({ type: 'text', text: `${label}: fragmento en x=${tile.left}, y=${tile.top}. Los cortes entre fragmentos no son defectos de la web.` },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: tile.data } })
        }
      }
      return blocks
    }
    const result = await verifyProject(projectBuildWorkspace(workspace, input.cwd, projectScreenshot), { ...input,
      startRound: used + 1,
      onRound: round => { rounds.set(key, round) },
      async review({ round, screenshots: paths, checklist }) {
        stage = 'review_model'
        const response = await ask('/internal/runner/review', 'Revisa las capturas web. Devuelve SOLO un array JSON de cadenas: [] si no hay problemas, o ["Problema accionable y su ubicación"] si los hay. Máximo 20 cadenas, cada una de hasta 1200 caracteres. No devuelvas objetos, Markdown ni explicaciones fuera del array.',
          [{ type: 'text', text: `Ronda ${round}; comprueba ${checklist.join(', ')}. No inventes problemas.` }, ...await screenshots(paths)], signal)
        stage = 'review_parse'
        reviewResponse = response
        const result = parseReviewProblems(response)
        stage = 'stage'
        return result
      },
      async revise({ round, problems, screenshots: paths }) {
        const outcome = await reviseProject({ workspace, cwd: input.cwd, round, problems, images: await screenshots(paths),
          request: (system, content) => send('/internal/runner/revise', system, content, signal),
          onStage: next => { stage = next } })
        stage = 'checks'
        return outcome
      },
    })
    return result.ok ? { ...result, committed } : result
    } catch (error) {
      // Operator-only diagnostics: no model content, source, URLs, exception text or capabilities.
      if (!signal?.aborted) console.error(JSON.stringify({ event: 'runner.delivery_failed', stage,
        ...(error instanceof RunnerHttpError ? { status: error.status } : {}),
        ...(lastReply && stage.endsWith('_model') ? { stopReason: lastReply.stopReason, outputTokens: lastReply.outputTokens } : {}),
        ...(stage === 'review_parse' ? { format: modelJsonShape(reviewResponse) } : {}) }))
      throw error
    } finally {
      done.resolve()
      if (pending.get(key) === done.promise) pending.delete(key)
    }
  } }
  const deliverable: DeliverableTool = async (input, signal) => {
    const previous = input.id ? await remote.command<{ version: number; draft: DeliverableDraft }>('delivery', input.id) : undefined
    if (previous && previous.draft.kind !== input.kind) throw new Error('No se permite cambiar el tipo de entregable.')
    const draft = await generateDeliverable(({ system, prompt }) => ask('/internal/model', system, [{ type: 'text', text: prompt }], signal),
      input.kind, input.prompt, previous?.draft)
    let committed
    const workspace = new LocalRunnerWorkspace({ root, caFile, uploader: async path => {
      const result = await objects.delivery(path, { kind: input.kind, ...(input.id && previous ? { id: input.id, version: previous.version } : {}) }, signal)
      committed = result.artifact
      return result
    } })
    await uploadDeliverable(workspace, draft)
    if (!committed) throw new Error('No se registró el entregable.')
    return committed
  }
  return { project, deliverable }
}
