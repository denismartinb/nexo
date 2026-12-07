import { z } from 'zod'
import { resolve } from 'node:path'
import { projectBuildWorkspace } from '../projects/runner.ts'
import type { DeliverableDraft } from '../../apps/web/src/deliverable-contract.ts'
import { uploadDeliverable } from './artifacts/convert.ts'
import { generateDeliverable } from './artifacts/model.ts'
import type { Tokens } from './budget.ts'
import type { HttpRunnerObjects } from './objects.ts'
import type { ProjectTooling } from './projects.ts'
import { RunnerHttpError, type HttpRunnerStore, type RunnerHttp } from './remote.ts'
import type { DeliverableTool } from './tools/types.ts'
import { designPrompt, verifyProject } from './verify-project.ts'
import { LocalRunnerWorkspace } from './workspace.ts'
import { projectScreenshot, visionTiles } from './vision.ts'
import { modelRequestTimeoutMs, sdkOutputTokens } from './model-limits.ts'
import { modelJsonShape, parseModelJson, parseReviewProblems } from './model-json.ts'

type Block = { type: 'text'; text: string } |
  { type: 'image'; source: { type: 'base64'; media_type: 'image/png'; data: string } }
const changes = z.array(z.strictObject({ path: z.string().regex(/^[\w@.-]+(?:\/[\w@.-]+)*$/),
  text: z.string().max(100_000) })).min(1).max(20)

export async function deliveryTools(options: { root: string; caFile?: string; objects: HttpRunnerObjects; remote: RunnerHttp; store: HttpRunnerStore }) {
  const { root, caFile, objects, remote, store } = options
  async function ask(route: '/internal/model' | '/internal/runner/review' | '/internal/runner/revise',
    system: string, content: Block[], signal?: AbortSignal) {
    if (!await store.allowed()) throw new Error('No queda presupuesto para revisar la entrega.')
    const timeout = AbortSignal.timeout(modelRequestTimeoutMs)
    const reply = await remote.post(route, { launch: remote.launch, payload: {
      max_tokens: route === '/internal/runner/revise' ? sdkOutputTokens : 4096, system, messages: [{ role: 'user', content }],
    } }, signal ? AbortSignal.any([signal, timeout]) : timeout)
    const result = await reply.json() as { usage?: Tokens; content?: Block[]; stop_reason?: string }
    if (result.usage && !await store.recordTurn(result.usage)) throw new Error('Presupuesto de entrega agotado.')
    if (result.stop_reason !== 'end_turn') throw new Error('El modelo no terminó la entrega.')
    return result.content?.filter(block => block.type === 'text').map(block => block.text).join('') ?? ''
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
    async function screenshots(paths?: { desktop: string; mobile: string }): Promise<Block[]> {
      if (!paths) return []
      const blocks: Block[] = []
      let encodedBytes = 0
      for (const [label, path] of [['Escritorio', paths.desktop], ['Móvil', paths.mobile]]) {
        const bytes = await workspace.readFile(path)
        for (const tile of visionTiles(bytes)) {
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
        stage = 'revision_sources'
        const inventory = await workspace.exec('find . -maxdepth 4 -type f -not -path "./node_modules/*" -not -path "./dist/*" -not -path "./.nexo-audit/*" | head -100',
          { cwd: input.cwd })
        const sources: Record<string, string> = {}
        let remaining = 100_000
        for (const file of inventory.stdout.split('\n')) {
          if (!/^\.\/(?:[\w-]+\/)*[\w.-]+\.(?:html|css|tsx?|jsx?)$/.test(file) || remaining <= 0) continue
          const content = await workspace.readFile(input.cwd + '/' + file.slice(2))
          if (content.length > remaining) continue
          sources[file.slice(2)] = content.toString('utf8')
          remaining -= content.length
        }
        stage = 'revision_model'
        const response = await ask('/internal/runner/revise',
          'Corrige estos problemas sin modificar pruebas, configuraciones, dependencias ni el verificador. Devuelve SOLO JSON [{"path":"clave EXACTA de sources, sin prefijo project/ ni ./","text":"contenido completo"}]. No añadas archivos ni devuelvas rutas .test., .spec. o vite.config. No Markdown ni explicaciones.',
          [{ type: 'text', text: JSON.stringify({ round, problems, sources }) }, ...await screenshots(paths)], signal)
        stage = 'revision_parse'
        const patch = changes.parse(parseModelJson(response))
        stage = 'revision_paths'
        for (const file of patch) if (!Object.hasOwn(sources, file.path) || /(?:\.test\.|\.spec\.|^vite\.config\.)/.test(file.path))
          throw new Error('La corrección incluye una ruta no autorizada.')
        for (const file of patch) await workspace.writeFile(input.cwd + '/' + file.path, file.text)
        stage = 'checks'
      },
    })
    return result.ok ? { ...result, committed } : result
    } catch (error) {
      // Operator-only diagnostics: no model content, source, URLs, exception text or capabilities.
      if (!signal?.aborted) console.error(JSON.stringify({ event: 'runner.delivery_failed', stage,
        ...(error instanceof RunnerHttpError ? { status: error.status } : {}),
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
