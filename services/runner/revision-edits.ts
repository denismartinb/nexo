import { z } from 'zod'
import type { Block, ModelReply } from './delivery-model.ts'
import { parseModelJson } from './model-json.ts'
import type { RunnerWorkspace } from './workspace.ts'

const edits = z.array(z.strictObject({
  path: z.string().regex(/^[\w@.-]+(?:\/[\w@.-]+)*$/),
  find: z.string().min(1).max(50_000),
  replace: z.string().max(100_000),
})).min(1).max(40)
const protectedPath = /(?:\.test\.|\.spec\.|^vite\.config\.)/

export type RevisionRejection = 'json' | 'schema' | 'path' | 'not_found' | 'ambiguous'
export class RevisionRejected extends Error {
  readonly reason: RevisionRejection
  constructor(reason: RevisionRejection) {
    super('La corrección no es aplicable.')
    this.reason = reason
  }
}

/** Valida y materializa en memoria TODAS las ediciones; si una falla no devuelve nada. */
export function applyRevisionEdits(sources: Readonly<Record<string, string>>, response: string) {
  let value: unknown
  try { value = parseModelJson(response) } catch { throw new RevisionRejected('json') }
  const parsed = edits.safeParse(value)
  if (!parsed.success) throw new RevisionRejected('schema')
  const files = new Map<string, string>()
  for (const edit of parsed.data) {
    if (!Object.hasOwn(sources, edit.path) || protectedPath.test(edit.path)) throw new RevisionRejected('path')
    const current = files.get(edit.path) ?? sources[edit.path]
    const at = current.indexOf(edit.find)
    if (at < 0) throw new RevisionRejected('not_found')
    if (current.indexOf(edit.find, at + 1) >= 0) throw new RevisionRejected('ambiguous')
    files.set(edit.path, current.slice(0, at) + edit.replace + current.slice(at + edit.find.length))
  }
  return files
}

export const revisionSystem = 'Corrige estos problemas con ediciones mínimas, sin modificar pruebas, configuraciones, dependencias ni el verificador. ' +
  'Devuelve SOLO JSON [{"path":"clave EXACTA de sources, sin prefijo project/ ni ./","find":"fragmento literal copiado de sources que aparezca UNA sola vez en ese archivo","replace":"texto que lo sustituye"}]. ' +
  'Las ediciones se aplican en orden; usa fragmentos cortos pero únicos y varias ediciones para varias zonas. ' +
  'No reescribas archivos completos, no añadas archivos ni devuelvas rutas .test., .spec. o vite.config. No Markdown ni explicaciones.'

export type RevisionOutcome = 'applied' | 'incomplete'

export async function reviseProject(options: {
  workspace: Pick<RunnerWorkspace, 'exec' | 'readFile' | 'writeFile'>
  cwd: string; round: number; problems: string[]; images?: Block[]
  request(system: string, content: Block[]): Promise<ModelReply>
  onStage?(stage: 'revision_sources' | 'revision_model' | 'revision_parse' | 'revision_write'): void
}): Promise<RevisionOutcome> {
  const { workspace, cwd, round, problems } = options
  options.onStage?.('revision_sources')
  const inventory = await workspace.exec('find . -maxdepth 4 -type f -not -path "./node_modules/*" -not -path "./dist/*" -not -path "./.nexo-audit/*" | head -100', { cwd })
  const sources: Record<string, string> = {}
  let remaining = 100_000
  for (const file of inventory.stdout.split('\n')) {
    if (!/^\.\/(?:[\w-]+\/)*[\w.-]+\.(?:html|css|tsx?|jsx?)$/.test(file) || remaining <= 0) continue
    const content = await workspace.readFile(cwd + '/' + file.slice(2))
    if (content.length > remaining) continue
    sources[file.slice(2)] = content.toString('utf8')
    remaining -= content.length
  }
  options.onStage?.('revision_model')
  const reply = await options.request(revisionSystem, [{ type: 'text', text: JSON.stringify({ round, problems, sources }) }, ...options.images ?? []])
  const incomplete = (reason: 'truncated' | RevisionRejection) => {
    // Diagnóstico de operador: solo metadatos, sin contenido del modelo ni del usuario.
    console.error(JSON.stringify({ event: 'runner.revision_incomplete', round, reason, stopReason: reply.stopReason, outputTokens: reply.outputTokens }))
    return 'incomplete' as const
  }
  if (reply.stopReason !== 'end_turn') return incomplete('truncated')
  options.onStage?.('revision_parse')
  let files
  try { files = applyRevisionEdits(sources, reply.text) }
  catch (error) { if (error instanceof RevisionRejected) return incomplete(error.reason); throw error }
  options.onStage?.('revision_write')
  for (const [path, text] of files) await workspace.writeFile(cwd + '/' + path, text)
  return 'applied'
}
