export type Outcome = 'pending' | 'approved' | 'rejected' | 'decided'
export type MissionMode = 'standard' | 'personal' | 'professional'
export type Permissions = { browse: boolean; prepare: boolean }
export const defaultPermissions: Permissions = { browse: true, prepare: true }
export function permissionIssue(mode: MissionMode, permissions: Permissions) {
  if (mode === 'standard') return ''
  if (!permissions.browse) return 'Permite leer y consultar información para usar este ejemplo con el navegador.'
  if (!permissions.prepare) return 'Permite preparar formularios y crear borradores para usar este ejemplo.'
  return ''
}
export type Mission = { id: string; bot: string; goal: string; model: string; started: number; mode?: MissionMode; output?: 'Chat' | 'Lienzo' | 'Entregables'; routing?: Routing }
export type Decision = {
  id: string; mission: string; type: 'Aprobación' | 'Decisión' | 'Bloqueo'; title: string
  detail: string; evidence: string; alternatives: string[]; result?: string
}
export type Entry = { id: string; time: number; title: string; detail: string; kind: 'mission' | 'decision' | 'automation' }
export const models = [
  { id: 'claude-pro', name: 'Claude Pro · Tu suscripción', text: 'Claude Code nativo · Sonnet (alias) · Conexión simulada' },
  { id: 'gemini', name: 'Gemini · Vertex AI', text: 'Facturación de Google Cloud' },
  { id: 'claude-vertex', name: 'Claude · Vertex AI', text: 'Modelo de Anthropic servido por Google Cloud' },
  { id: 'claude-api', name: 'Claude · API de Anthropic', text: 'Credencial API y facturación independientes' },
]
export const modelName = (id: string) => models.find(model => model.id === id)?.name ?? id
export type Routing = { exhausted: boolean; fallback: 'wait' | 'gemini' | 'claude-vertex' }
export const defaultRouting: Routing = { exhausted: false, fallback: 'wait' }
export function routeMission(mission: Mission) {
  if (mission.model !== 'claude-pro' || !mission.routing?.exhausted) return { model: mission.model, reason: '' }
  return mission.routing.fallback === 'wait'
    ? { model: mission.model, reason: 'En cola hasta que se restablezca la cuota de Claude Pro.' }
    : { model: mission.routing.fallback, reason: 'Cuota de Claude Pro agotada; se aplica la alternativa autorizada de Vertex AI.' }
}
export const example: Mission = { id: 'catalogo', bot: 'Nexo de operaciones', goal: 'Preparar la revisión del catálogo digital', model: 'gemini', started: 0 }
export const steps = [
  { id: 'scope', title: 'Definir el alcance', role: 'Planificador', depends: [], finish: 1200, logs: ['$ leer objetivo', '✓ alcance y entregables registrados'] },
  { id: 'sources', title: 'Revisar fuentes', role: 'Agente de datos', depends: ['scope'], finish: 4100, logs: ['$ comprobar fuentes de solo lectura', '✓ inventario disponible'] },
  { id: 'quality', title: 'Validar consistencia', role: 'Agente de calidad', depends: ['scope'], finish: 6200, logs: ['$ ejecutar comprobaciones simuladas', '✓ informe de comprobaciones generado'] },
  { id: 'summary', title: 'Preparar borrador', role: 'Agente de síntesis', depends: ['scope'], finish: 8000, logs: ['$ reunir hallazgos en un borrador', '✓ borrador preparado'] },
  { id: 'deliver', title: 'Consolidar y entregar', role: 'Coordinador', depends: ['sources', 'quality', 'summary'], finish: Infinity, logs: ['$ reunir resultados validados', '✓ entrega interna registrada'] },
]
export function stepState(step: typeof steps[number], elapsed: number, outcome: Outcome) {
  if (step.id === 'deliver') {
    if (steps.slice(1, 4).some(branch => elapsed < branch.finish)) return 'En cola'
    return { pending: 'Necesita decisión', approved: 'Completado', rejected: 'Detenido', decided: 'Completado' }[outcome]
  }
  if (elapsed >= step.finish) return 'Completado'
  return step.depends.some(id => elapsed < (steps.find(dependency => dependency.id === id)?.finish ?? 0)) ? 'En cola' : 'En curso'
}
export function deliveryOutcome(decision?: Decision): Outcome {
  if (!decision?.result) return 'pending'
  if (decision.result === 'Rechazar') return 'rejected'
  return decision.result === 'Aprobar' ? 'approved' : 'decided'
}
export function deliveryRequest(mission: Mission): Decision {
  return { id: mission.id + '-delivery', mission: mission.id, type: 'Aprobación',
    title: '¿Registrar la entrega interna?', detail: 'Las tres ramas terminaron. Tú decides si el borrador se registra como entrega de la misión.',
    evidence: 'Misión: ' + mission.goal + ' · No se envía nada fuera de Nexo.', alternatives: ['Rechazar', 'Aprobar'] }
}
export const initialDecisions: Decision[] = [
  { id: 'source', mission: 'monitor-demo', type: 'Bloqueo', title: 'Falta acceso al panel de métricas', detail: 'El monitor no tiene acceso a la fuente primaria. Puede seguir con una fuente de muestra o dejar el monitor en espera.', evidence: 'Monitor · Rendimiento del catálogo · Sin acceso a datos reales', alternatives: ['Dejar en espera', 'Usar fuente de muestra'] },
  { id: 'format', mission: 'report-demo', type: 'Decisión', title: '¿Qué formato quieres para el informe semanal?', detail: 'Para la revisión del lunes, Nexo recomienda una página con las tres métricas clave. También puede preparar un desglose por equipo.', evidence: 'Informe semanal · Recomendación: resumen ejecutivo', alternatives: ['Desglose por equipo', 'Resumen ejecutivo'] },
]
export type AutomationKind = 'Horario' | 'Evento' | 'Monitor'
export type Automation = {
  id: string; kind: AutomationKind; title: string; instruction: string; source: string; condition: string; active: boolean
}
export const initialAutomations: Automation[] = [
  { id: 'support', kind: 'Evento', title: 'Escuchar #soporte', instruction: 'Prepara un borrador de diagnóstico para nuevas incidencias.', source: 'Slack · #soporte', condition: 'Mensaje etiquetado como incidencia', active: true },
  { id: 'ci', kind: 'Horario', title: 'Revisar el estado de CI', instruction: 'Resume las pruebas fallidas sin publicar mensajes.', source: 'Laborables a las 09:00 · Europe/Madrid', condition: 'Una ejecución por día', active: true },
  { id: 'latency', kind: 'Monitor', title: 'Vigilar la latencia del catálogo', instruction: 'Registra un aviso interno si se supera el umbral.', source: 'p95 del catálogo · cada 15 min', condition: '> 800 ms en dos lecturas', active: true },
]
