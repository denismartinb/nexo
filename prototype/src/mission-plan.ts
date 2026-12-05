import { deliveryOutcome, deliveryRequest, routeMission, steps, stepState, type Decision, type Mission, type MissionMode } from './simulation.ts'

type State = ReturnType<typeof stepState>
type Gate = { title: string; detail: string; evidence: string; alternatives?: string[] }
type NodeSpec = {
  id: string; phase: string; title: string; role: string; depends: string[]; duration: number; logs: string[]
  gate?: Gate; change?: string
}
type PlanNode = NodeSpec & { state: State; start: number; end: number }
type Results = Record<string, string | { choice: string; time: number }>

export const modes: { id: MissionMode; label: string }[] = [
  { id: 'standard', label: 'General' }, { id: 'personal', label: 'Personal · navegador' }, { id: 'professional', label: 'Profesional · CMS y web' },
]
export const outputs = ['Chat', 'Lienzo', 'Entregables'] as const
export type Output = typeof outputs[number]
export const demos = {
  professional: 'Crea un CMS con las pautas de marca de Estudio Norte. Diseña, codifica y prueba la web, registra un espacio en el CMS, crea el sitio con su editor y publícalo.',
  personal: 'Lee mis correos, webs y documentos de muestra, completa el registro de un taller y compra la entrada si apruebo el pago.',
}
const testChange = 'Las pruebas detectaron contraste insuficiente en el botón de registro. Nexo incorpora un subagente de accesibilidad antes de la regresión. No cambia el alcance ni añade gasto externo.'
const pro: NodeSpec[] = [
  { id: 'design', phase: 'Diseñar', title: 'Diseñar con las pautas de marca', role: 'Agente de diseño', depends: [], duration: 2100, logs: ['$ leer pautas de Estudio Norte', '✓ sistema visual listo'] },
  { id: 'content', phase: 'Diseñar', title: 'Definir el esquema editorial', role: 'Agente de contenido', depends: [], duration: 1700, logs: ['$ modelar páginas y colecciones', '✓ esquema editorial listo'] },
  { id: 'code', phase: 'Codificar', title: 'Construir el CMS y la plantilla', role: 'Agente de ingeniería', depends: ['design', 'content'], duration: 1700, logs: ['$ construir en entorno aislado', '✓ compilación de muestra lista'] },
  { id: 'test', phase: 'Probar', title: 'Ejecutar pruebas del sitio', role: 'Agente de calidad', depends: ['code'], duration: 1600, logs: ['$ validar navegación y estilos', '✓ exploración inicial registrada'] },
  { id: 'regression', phase: 'Probar', title: 'Validar la versión candidata', role: 'Agente de calidad', depends: ['test'], duration: 1500, logs: ['$ comprobar la regresión', '✓ candidato de publicación listo'] },
  { id: 'operate', phase: 'Usar', title: 'Registrar un espacio y crear el sitio', role: 'Operador', depends: ['regression'], duration: 3600, logs: ['$ abrir editor de pruebas', '✓ sitio creado desde el CMS'] },
  { id: 'domain', phase: 'Publicar', title: 'Elegir dominio', role: 'Coordinador', depends: ['operate'], duration: 0, logs: ['$ comprobar opciones de dominio', '✓ destino de publicación elegido'], gate: {
    title: '¿Autorizar la compra del dominio?', detail: 'Puedes aprobar un dominio de 12 € al año o usar la URL de prueba sin coste. La publicación se confirma por separado.',
    evidence: 'estudio-norte.example · 12 €/año simulados · Sin cargo real', alternatives: ['Usar URL de prueba', 'Aprobar compra'],
  } },
  { id: 'publish', phase: 'Publicar', title: 'Publicar la versión validada', role: 'Agente de entrega', depends: ['domain'], duration: 0, logs: ['$ publicar la revisión aprobada', '✓ publicación simulada registrada'], gate: {
    title: '¿Publicar la web de Estudio Norte?', detail: 'La versión candidata pasó la validación simulada. Aprueba la publicación o conserva la vista previa privada.',
    evidence: 'Versión v2 · No se subirá ningún sitio real',
  } },
]
const personal: NodeSpec[] = [
  { id: 'read', phase: 'Investigar', title: 'Leer correo, webs y documentos', role: 'Operador', depends: [], duration: 3000, logs: ['$ revisar fuentes de muestra', '✓ taller y condiciones verificados'] },
  { id: 'compare', phase: 'Investigar', title: 'Comparar las condiciones', role: 'Agente de síntesis', depends: [], duration: 1800, logs: ['$ revisar horarios y cancelación', '✓ recomendación preparada'] },
  { id: 'form', phase: 'Preparar', title: 'Rellenar el formulario', role: 'Operador', depends: ['read', 'compare'], duration: 2400, logs: ['$ rellenar campos con datos de muestra', '✓ formulario listo, sin enviar'] },
  { id: 'register', phase: 'Confirmar', title: 'Enviar el registro', role: 'Operador', depends: ['form'], duration: 0, logs: ['$ enviar registro de muestra', '✓ registro simulado'], gate: {
    title: '¿Enviar el registro del taller?', detail: 'El formulario está listo. En un servicio real, enviarlo compartiría tus datos con el organizador.',
    evidence: 'Taller de fotografía · Datos ficticios · No se realiza ningún envío real',
  } },
  { id: 'pay', phase: 'Confirmar', title: 'Pagar la entrada', role: 'Operador', depends: ['register'], duration: 0, logs: ['$ confirmar importe', '✓ compra simulada registrada'], gate: {
    title: '¿Autorizar el pago de la entrada?', detail: 'El registro está confirmado en la demo. Se requiere una aprobación independiente para la compra.',
    evidence: 'Taller de fotografía · 24 € una sola vez · No se realiza ningún cargo',
  } },
]

const repair: NodeSpec = {
  id: 'a11y', phase: 'Probar', title: 'Corregir el contraste', role: 'Subagente de accesibilidad', depends: ['test'], duration: 2200,
  logs: ['$ ajustar contraste del botón', '✓ contraste revisado'], change: testChange,
}
export const replanAt = 4800
export const readChoice = (result: Results[string] | undefined) => typeof result === 'string' ? result : result?.choice

export function missionPlan(mission: Mission, now: number, results: Results) {
  const waiting = mission.model === 'claude-pro' && mission.routing?.exhausted && mission.routing.fallback === 'wait'
  const elapsed = waiting ? -1 : mission.started ? Math.max(0, now - mission.started) : Infinity
  const route = routeMission(mission)
  if (!mission.mode || mission.mode === 'standard') {
    const decision = deliveryRequest(mission)
    decision.result = readChoice(results[decision.id])
    const outcome = deliveryOutcome(decision)
    const nodes: PlanNode[] = steps.map((step, index) => ({
      ...step, phase: index === 0 ? 'Planificación' : index === 4 ? 'Entrega' : 'Trabajo en paralelo',
      duration: 0, start: 0, end: step.finish, state: waiting ? 'En cola' : stepState(step, elapsed, outcome),
    }))
    return { nodes, requests: nodes.at(-1)?.state === 'En cola' ? [] : [decision], version: 1, changes: [] as string[], route, waiting }
  }
  let spec = mission.mode === 'personal' ? personal : pro
  const revised = mission.mode === 'professional' && elapsed >= replanAt
  if (revised) spec = spec.flatMap(node => node.id === 'regression' ? [repair, { ...node, depends: [repair.id] }] : [node])

  const byId = new Map<string, PlanNode>()
  const requests: Decision[] = []
  for (const node of spec) {
    const dependencies = node.depends.map(id => byId.get(id)!)
    const start = Math.max(0, ...dependencies.map(item => item.end))
    let end = start + node.duration
    let state: State
    if (dependencies.some(item => item.state === 'Detenido')) {
      state = 'Detenido'
      end = Infinity
    } else if (dependencies.some(item => item.state !== 'Completado') || elapsed < start) {
      state = 'En cola'
      end = Infinity
    } else if (node.gate) {
      const id = mission.id + '-' + node.id
      const stored = results[id]
      const result = readChoice(stored)
      requests.push({ ...node.gate, id, mission: mission.id, type: 'Aprobación', alternatives: node.gate.alternatives ?? ['Rechazar', 'Aprobar'], result })
      state = !result ? 'Necesita decisión' : result === 'Rechazar' ? 'Detenido' : 'Completado'
      end = state === 'Completado' ? typeof stored === 'object' ? Math.max(start, stored.time - mission.started) : start : Infinity
    } else {
      state = elapsed < end ? 'En curso' : 'Completado'
    }
    byId.set(node.id, { ...node, start, end, state })
  }
  return { nodes: [...byId.values()], requests, version: revised ? 2 : 1, changes: revised ? [testChange] : [], route, waiting }
}
export type MissionPlan = ReturnType<typeof missionPlan>
