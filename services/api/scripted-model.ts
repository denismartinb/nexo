import { setTimeout as delay } from 'node:timers/promises'
import { PromptModel } from './model.ts'
import type { Node } from './mission.ts'
import { ProjectProblem } from './project.ts'

function draftFor(goal: string) {
  const recipient = /\b(?:correo|email)\s+(?:a|para)\s+(.+?)(?=\s+(?:para|sobre|por|el día|mañana)\b|[,;.!?]|$)/iu.exec(goal)?.[1]
  const topic = /\b(?:sobre|para confirmar|para avisar de|acerca de)\s+(.+?)[.!?]*$/iu.exec(goal)?.[1]
  if (/\b(?:correo|email|outlook)\b/i.test(goal)) {
    const address = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.exec(goal)?.[0]
    return `## Borrador de correo\n\n**Para:** ${address ?? recipient ?? 'Por confirmar'}\n\n**Asunto:** ${topic ?? 'Confirmación de los detalles'}\n\nHola${recipient && !recipient.includes('@') ? ' ' + recipient : ''},\n\n${topic ? 'Te escribo por lo siguiente: ' + topic + '. ¿Me confirmas si te va bien?' : '¿Me confirmas los detalles cuando puedas? Así puedo preparar lo necesario.'}\n\nGracias y un saludo.\n\nBorrador para revisar antes del envío.`
  }
  return `## Propuesta para avanzar\n\n${goal ? 'Para «' + goal + '», ¿qué datos o material quieres que use? Si ya tienes una referencia, puedes pegarla aquí.' : '¿Qué quieres que cambie del resultado anterior?'}`
}

export class ScriptedModel extends PromptModel {
  readonly model = 'scripted'
  private readonly blockedGoals = new Set<string>()
  protected async ask(instruction: string, input: any, json = false, progress?: (delta: string) => void, signal?: AbortSignal) {
    await delay(320, undefined, { signal })
    if (signal?.aborted) throw signal.reason
    if (json && instruction.startsWith('Devuelve solo el JSON de un cartel')) {
      return JSON.stringify({ title: 'Inauguración', subtitle: 'Celebra con nosotros', action: 'Te esperamos',
        background: '#fff0dc', titleSize: 32, ...input.previous, ...(input.request.includes('rojo') ? { background: '#bb0000' } : {}) })
    }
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
    if (json && instruction.startsWith('Escribe solo el archivo')) return JSON.stringify({ code: 'export default function App() { return <main>Estudio Nexo</main> }', done: true })
    if (json && instruction.startsWith('Selecciona solo los archivos')) return JSON.stringify(['src/App.jsx'])
    if (json && instruction.startsWith('¿La petición pide')) return JSON.stringify({ private: false })
    if (json && instruction.startsWith('Define de dos a seis comprobaciones')) return JSON.stringify([{ kind: 'text', name: 'Estudio Nexo' }])
    const node = input?.node as Node | undefined
    const goal = String(input?.goal ?? '')
    if (!json && node?.tool === 'draft' && goal.includes('tabla de precios de fútbol e2e')) {
      return '```json\n' + JSON.stringify({
        title: 'Precios del fútbol de Movistar', description: 'Comparación con datos de prueba.',
        table: { headers: ['Paquete', 'Precio mensual'], rows: [['Todo el fútbol', '45 €'], ['LaLiga', '32 €'], ['Champions', '21 €']] },
        note: 'Consulta las condiciones de cada paquete.', sources: ['https://www.movistar.es/'],
      }) + '\n```'
    }
    if (!json && node?.tool === 'draft' && goal.includes('comparación interactiva e2e')) {
      const response = '## Comparación del equipo\n\nDatos facilitados para la prueba determinista.\n\n| Equipo | Coste mensual | Capacidad | Balance |\n| --- | --- | --- | --- |\n| Norte | 19 € | 120 | -10 |\n| Sur | 39 € | 250 | 20 |\n| Éste | 9 € | 80 | 0 |\n\n- **Recomendación:** elegir según capacidad.\n- Los datos de esta prueba no son tarifas de un proveedor.\n\n![Referencia visual de Google](https://www.gstatic.com/images/branding/googlelogo/2x/googlelogo_color_272x92dp.png)\n\n[Fuente de la imagen](https://www.google.com)\n\n```js\nconst total = 19 + 39 + 9\n```'
      progress?.(response)
      return response
    }
    if (!json && node?.tool === 'draft' && /(página web|sitio web|una web|html|vista web)/i.test(goal)) {
      const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Estudio Nexo</title><style>body{margin:0;background:#f4f1e9;color:#1c262e;font:16px/1.5 system-ui}main{max-width:760px;margin:12vh auto;padding:48px}small{letter-spacing:.16em;text-transform:uppercase;color:#62716d}h1{max-width:560px;font-size:clamp(42px,8vw,76px);line-height:.98}a{display:inline-block;padding:12px 18px;border-radius:99px;background:#1c262e;color:white;text-decoration:none}</style></head><body><main><small>Estudio Nexo · Propuesta web</small><h1>Ideas que se convierten en acción.</h1><p>Una propuesta clara para dar forma al próximo gran proyecto.</p><a href="#propuesta">Ver propuesta</a></main></body></html>'
      const interaction = goal.includes('interacción html e2e')
        ? '<button type="button" id="add">Añadir tarea</button><p role="status" id="count">0 tareas</p><script>let count=0;document.getElementById("add").addEventListener("click",()=>{document.getElementById("count").textContent=String(++count)+" tareas"})</script>' : ''
      const response = `\`\`\`html\n${html.replace('</main>', interaction + '</main>')}\n\`\`\``
      progress?.(response)
      return response
    }
    const question = typeof input?.question === 'string' ? input.question : undefined
    const response = draftFor(question ? `${goal}. Cambio solicitado: ${question}` : goal)
    progress?.(response)
    return json ? '{}' : response
  }
}
