import { setTimeout as delay } from 'node:timers/promises'
import { PromptModel } from './model.ts'
import type { Node } from './mission.ts'

export class ScriptedModel extends PromptModel {
  readonly model = 'scripted'
  protected async ask(instruction: string, input: any, json = false, progress?: (delta: string) => void, signal?: AbortSignal) {
    await delay(320, undefined, { signal })
    if (signal?.aborted) throw signal.reason
    if (json && instruction.startsWith('Diseña entre')) return JSON.stringify([
      { id: 'investigar', title: 'Entender el objetivo', instruction: 'Analizar la petición y ordenar los requisitos.', tool: 'research', dependsOn: [], risks: [] },
      { id: 'entrega', title: 'Preparar la entrega', instruction: 'Redactar un resultado útil para el objetivo.', tool: 'draft', dependsOn: ['investigar'], risks: [] },
    ])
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
    const response = `Respuesta del proveedor de pruebas: ${node?.title ?? 'tarea'} completada para «${input?.goal ?? 'tu objetivo'}».`
    progress?.(response)
    return json ? '{}' : response
  }
}
