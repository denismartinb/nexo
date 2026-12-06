import { setTimeout as delay } from 'node:timers/promises'
import { PromptModel } from './model.ts'
import type { Node } from './mission.ts'
import { ProjectProblem } from './project.ts'

export class ScriptedModel extends PromptModel {
  readonly model = 'scripted'
  private readonly blockedGoals = new Set<string>()
  protected async ask(instruction: string, input: any, json = false, progress?: (delta: string) => void, signal?: AbortSignal) {
    await delay(320, undefined, { signal })
    if (signal?.aborted) throw signal.reason
    if (json && instruction.startsWith('Diseña entre')) {
      const goal = String(input?.goal ?? '').toLocaleLowerCase('es')
      const blocker = goal.includes('bloqueo')
      if (blocker && !this.blockedGoals.has(goal)) {
        this.blockedGoals.add(goal)
        throw new ProjectProblem(403, 'El proveedor scripted necesita que se resuelva este bloqueo de acceso.')
      }
      const risk = goal.includes('decide') ? 'publication' : goal.includes('aprueba') ? 'irreversible' : undefined
      return JSON.stringify([
        { id: 'investigar', title: 'Entender el objetivo',
          instruction: 'Analizar la petición y ordenar los requisitos.', tool: 'research', dependsOn: [], risks: [] },
        { id: 'entrega', title: 'Preparar la entrega', instruction: 'Redactar un resultado útil para el objetivo.',
          tool: 'draft', dependsOn: ['investigar'], risks: risk ? [risk] : [] },
      ])
    }
    if (json && instruction.startsWith('Evalúa')) return JSON.stringify({ ok: true, reason: 'El resultado determinista cumple el objetivo de prueba.' })
    if (json && instruction.startsWith('Identifica UNA tarea nueva')) return JSON.stringify({
      reason: 'La verificación local detectó un punto adicional.',
      node: { title: 'Verificación adicional', instruction: 'Revisar el resultado.', tool: 'review', risks: [] },
    })
    if (json && instruction.startsWith('Planifica una web React')) return JSON.stringify([
      { path: 'src/App.jsx', purpose: 'Componente principal.' },
      { path: 'test/app.test.js', purpose: 'Prueba del resultado.' },
    ])
    if (json && instruction.startsWith('Escribe solo el archivo')) return JSON.stringify({ code: 'export default function App() { return <main>Respuesta del proveedor de pruebas</main> }', done: true })
    if (json && instruction.startsWith('Selecciona solo los archivos')) return JSON.stringify(['src/App.jsx'])
    if (json && instruction.startsWith('¿La petición pide')) return JSON.stringify({ private: false })
    if (json && instruction.startsWith('Define de dos a seis comprobaciones')) return JSON.stringify([{ kind: 'text', name: 'Respuesta del proveedor de pruebas' }])
    const node = input?.node as Node | undefined
    const goal = String(input?.goal ?? '')
    if (!json && node?.tool === 'draft' && /(página web|sitio web|una web|html|vista web)/i.test(goal)) {
      const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Estudio Nexo</title><style>body{margin:0;background:#f4f1e9;color:#1c262e;font:16px/1.5 system-ui}main{max-width:760px;margin:12vh auto;padding:48px}small{letter-spacing:.16em;text-transform:uppercase;color:#62716d}h1{max-width:560px;font-size:clamp(42px,8vw,76px);line-height:.98}a{display:inline-block;padding:12px 18px;border-radius:99px;background:#1c262e;color:white;text-decoration:none}</style></head><body><main><small>Estudio Nexo · Propuesta web</small><h1>Ideas que se convierten en acción.</h1><p>Una propuesta clara para dar forma al próximo gran proyecto.</p><a href="#propuesta">Ver propuesta</a></main></body></html>'
      const response = `\`\`\`html\n${html}\n\`\`\``
      progress?.(response)
      return response
    }
    const response = `Respuesta del proveedor de pruebas: ${node?.title ?? 'tarea'} completada para «${input?.goal ?? 'tu objetivo'}».`
    progress?.(response)
    return json ? '{}' : response
  }
}
