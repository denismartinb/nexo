// Nexo v2.1 · contratos nuevos. Amplían events.ts (nexo-plan) y v2.ts de este paquete.
// Destino en el repo: packages/contracts/src/v21.ts, reexportado desde packages/contracts/src/index.ts
// Regla: añadir tipos o campos opcionales es compatible; cambiar o quitar exige subir CONTRACT_VERSION.
//
// Qué cambia en v2.1 respecto a v2:
//  - Los subagentes SIGUEN existiendo en el backend (Subagent de v2.ts), pero la interfaz ya no los muestra.
//    Cada subagente se presenta como una SECCIÓN de ficha o un PASO de plan.
//  - Cada misión elige un NIVEL de presentación: respuesta, línea viva, ficha o plan.
//  - «Necesito algo» (AttentionItem kind 'blocker') y elecciones (kind 'decision') comparten tarjeta con el OK.
//  - Artefactos nuevos: pdf, doc (colaborativo), sheet (hoja con fórmulas) y canvas (lienzo editable).
//  - Misiones largas (horas o días): esperar ≠ trabajar, despertadores, OK con caducidad, resumen «mientras no estabas»,
//    avisos agrupados en horas de silencio y tope de gasto por misión.
//  - Navegador en vivo: el usuario ve la web en directo, toma el control para login/códigos/captchas,
//    y solo se piden OK por INTENCIONES con efecto (pulsar «Confirmar»), nunca por peticiones de red.

import type { AttentionItem, AttentionKind, Usage } from './events.js'
import type { Palette, Subagent, SubagentState } from './v2.js'

export const CONTRACT_VERSION_V21 = 5 // 4: misiones largas · 5: navegador en vivo y toma de control

/* ───────────────────────── Nivel de presentación de una misión ───────────────────────── */

/**
 * answer · respuesta directa en una tarjeta (sin pasos visibles).
 * line   · «línea viva»: una frase que brilla mientras trabaja y se pliega en un resumen («Revisé 48 correos · 22 s»).
 * ficha  · la misión tiene una plantilla conocida (viaje, compra, trámite, evento, informe): el resultado es una ficha con secciones.
 * plan   · trabajo abierto y largo: lista de pasos que se propone, se tacha y se ancla arriba.
 */
export type MissionDisplay = 'answer' | 'line' | 'ficha' | 'plan'

export type TemplateId = 'trip' | 'purchase' | 'paperwork' | 'event' | 'report'

/**
 * Regla de elección del nivel. La decide el agente principal con la herramienta `set_display`,
 * pero el backend la valida con esta función y la corrige si el agente se equivoca.
 * Se puede SUBIR de nivel durante la misión (line → plan), nunca bajar.
 */
export function chooseDisplay(input: {
  /** Pasos o tareas paralelas que el agente ha previsto. */
  plannedSteps: number
  /** Estimación del agente en segundos. */
  estimatedSeconds: number
  /** Plantilla detectada, si la hay. */
  template?: TemplateId
}): MissionDisplay {
  if (input.template) return 'ficha'
  if (input.plannedSteps <= 1 && input.estimatedSeconds <= 8) return 'answer'
  if (input.plannedSteps <= 4 && input.estimatedSeconds <= 60) return 'line'
  return 'plan'
}

export function canTransition(from: MissionDisplay, to: MissionDisplay): boolean {
  const order: MissionDisplay[] = ['answer', 'line', 'plan', 'ficha']
  if (from === to) return true
  if (from === 'ficha' || to === 'answer') return false
  return order.indexOf(to) > order.indexOf(from)
}

/* ───────────────────────── Estado visible de una sección o paso ───────────────────────── */

/**
 * Lo que pinta el glifo de 16–18 px.
 * waiting_external · espera a un tercero o a un evento (reloj gris, SIN animación).
 * scheduled        · dormido hasta una hora concreta (reloj gris + hora a la derecha: «13:00»).
 */
export type WorkState = 'todo' | 'working' | 'waiting_external' | 'scheduled' | 'waiting_user' | 'done' | 'skipped' | 'failed'

/** Si el paso tiene una espera abierta (MissionWait), manda la espera sobre el estado del subagente. */
export function workStateOf(s: SubagentState, wait?: Pick<MissionWait, 'kind' | 'resolvedAt'>): WorkState {
  if (wait && !wait.resolvedAt && (s === 'running' || s === 'queued')) return wait.kind === 'time' ? 'scheduled' : 'waiting_external'
  switch (s) {
    case 'queued': return 'todo'
    case 'running': return 'working'
    case 'waiting_user': return 'waiting_user'
    case 'ready_for_review':
    case 'done': return 'done'
    case 'cancelled': return 'skipped'
    case 'failed': return 'failed'
  }
}

/** Contenido de una sección de ficha o del detalle desplegado de un paso. */
export type WorkBody =
  | { type: 'skeleton'; phrase: string } // «Mirando 12 hoteles en Alfama, máx. 110 €/noche»
  | { type: 'text'; text: string }
  | { type: 'options'; items: { label: string; value: string; note?: string; recommended?: boolean }[]; footnote?: string }
  | { type: 'table'; columns: string[]; rows: string[][]; highlightRow?: number }
  | { type: 'chips'; items: { label: string; on: boolean }[] } // criterios editables de una compra
  | { type: 'media'; imageUrl?: string; caption: string } // foto del hotel, captura de la web
  | { type: 'artifact'; artifactId: string }

/* ───────────────────────── Ficha ───────────────────────── */

export type FichaSection = {
  id: string
  /** Clave estable dentro de la plantilla: 'flights', 'hotel', 'dinner', 'itinerary', 'docs'… */
  key: string
  title: string // «Vuelos»
  icon: 'plane' | 'bed' | 'fork' | 'map' | 'id' | 'cart' | 'list' | 'doc' | 'mail' | 'table' | 'cal' | 'pin'
  state: WorkState
  /** Etiqueta a la derecha del título: «por persona», «3 de 34», «Ver». */
  meta?: string
  body: WorkBody
  /** Subagente del backend que la rellena. Nunca se muestra. */
  subagentId?: string
  /** Si espera OK o un dato, la tarjeta sube arriba y lleva los botones dentro. */
  attentionId?: string
  order: number
  updatedAt: number
}

export type Ficha = {
  missionId: string
  template: TemplateId
  title: string // «Viaje a Lisboa»
  /** Eyebrow: «19–23 dic · 2 personas · en marcha». El estado final lo compone statusLine(). */
  facts: string[]
  budget?: { spentCents: number; capCents: number; currency: 'EUR' }
  /** Para trámites: «14 de 22 facturas». */
  counter?: { done: number; total: number; unit: string }
  sections: FichaSection[]
  /** Acciones finales cuando todo está hecho: «Al calendario», «Compartir». */
  finalActions?: { id: string; label: string; icon: 'cal' | 'share' | 'dl' | 'mail' }[]
}

/** Orden de pintado: primero lo que espera al usuario, luego el orden de la plantilla. */
export function orderSections(sections: FichaSection[]): FichaSection[] {
  return [...sections].sort((a, b) => {
    const wa = a.state === 'waiting_user' ? 0 : 1
    const wb = b.state === 'waiting_user' ? 0 : 1
    return wa - wb || a.order - b.order
  })
}

export function missionPhase(states: WorkState[]): 'en marcha' | 'espera tu OK' | 'listo' {
  if (states.some((s) => s === 'waiting_user')) return 'espera tu OK'
  if (states.every((s) => s === 'done' || s === 'skipped')) return 'listo'
  return 'en marcha'
}

/** «19–23 dic · 2 personas · en marcha» */
export function statusLine(f: Pick<Ficha, 'facts' | 'sections'>): string {
  return [...f.facts, missionPhase(f.sections.map((s) => s.state))].join(' · ')
}

/* ───────────────────────── Plan ───────────────────────── */

export type PlanStepV21 = {
  id: string
  /** Verbo + objeto + límite: «Buscar vuelos», «Hotel en Alfama». */
  title: string
  /** Una línea con lo encontrado o lo que espera: «Mejor hasta ahora: TAP, 118 €». */
  sub?: string
  state: WorkState
  /** Lo que se ve al desplegar el paso (tocar la fila). */
  detail?: WorkBody
  subagentId?: string
  attentionId?: string
  order: number
}

export type Plan = {
  missionId: string
  /** 'proposed' = aún no empezado, con botones «Cambiar el plan» / «Empezar». */
  status: 'proposed' | 'running' | 'done'
  steps: PlanStepV21[]
}

export function planProgress(p: Plan): { done: number; total: number } {
  const total = p.steps.filter((s) => s.state !== 'skipped').length
  const done = p.steps.filter((s) => s.state === 'done').length
  return { done, total }
}

/** Fila de un subagente del backend → paso visible. */
export function stepFromSubagent(s: Subagent, order: number): PlanStepV21 {
  return { id: s.id, title: s.title, sub: s.phrase, state: workStateOf(s.state), subagentId: s.id, attentionId: s.attentionId, order }
}

/* ───────────────────────── Línea viva ───────────────────────── */

export type LiveLine = {
  missionId: string
  state: 'running' | 'done'
  /** Mientras corre: «Leyendo 48 correos de hoy…». */
  phrase: string
  /** Al terminar: «Revisé 48 correos». */
  summary?: string
  durationMs?: number
  /** Pasos que se ven al tocar la línea plegada. */
  steps: { title: string; sub?: string }[]
}

/** «Revisé 48 correos · 22 s», «Leí tus notas y el briefing · 1 min 4 s», «5 de 6 pasos · 1 h 50 min». */
export function collapsedLine(summary: string, durationMs: number): string {
  return `${summary} · ${formatDuration(durationMs)}`
}

export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

/* ───────────────────────── Hilo principal: piezas nuevas ───────────────────────── */

export type MainThreadItemV21 =
  /** Tarjeta de plan: se crea una vez y se ACTUALIZA en sitio. Al hacer scroll se ancla como píldora. */
  | { kind: 'plan'; id: string; at: number }
  /** Línea viva (una por ronda de trabajo corto). */
  | { kind: 'line'; id: string; at: number }
  /** Propuesta de ficha antes de empezar (chips de secciones + «Cambiar algo» / «Empezar»). */
  | { kind: 'ficha_proposal'; id: string; at: number; sections: string[]; constraints: string }
  /** Enlace a una sección de la ficha desde la conversación («Hotel · espera tu OK ›»). */
  | { kind: 'section_link'; id: string; at: number; sectionId: string }
  /** Pregunta con opciones visuales (estilos A/B). Es un AttentionItem kind 'decision'. */
  | { kind: 'choice'; id: string; at: number; attentionId: string }
  /** Sugerencias tras un resultado: «Firmar la autorización», «Responder a Laura». */
  | { kind: 'suggestions'; id: string; at: number; items: { label: string; prompt: string }[] }

/* ───────────────────────── «Necesita tu OK» en Inicio (bandeja) ───────────────────────── */

/** Lo que aparece arriba en Inicio. OK (approval), elección (decision) y «Necesito algo» (blocker) comparten tarjeta. */
export type InboxCard = {
  attention: AttentionItem
  missionTitle: string
  /** Icono de la misión: el de la plantilla o el del paso. */
  icon: FichaSection['icon'] | 'web'
  /** Botones que caben en la tarjeta. Máximo 2; el resto abre la misión. */
  actions: { id: string; label: string; primary: boolean; effect: 'resolve' | 'open' | 'upload' | 'connect' }[]
  /** Vista previa opcional (cuerpo del correo, foto del hotel). */
  preview?: { type: 'text'; text: string } | { type: 'image'; url: string; caption: string }
}

/** Orden: primero dinero y envíos, luego decisiones, luego bloqueos; dentro, el más antiguo arriba. */
export function sortInbox(cards: InboxCard[]): InboxCard[] {
  const rank = (k: AttentionKind) => (k === 'approval' ? 0 : k === 'decision' ? 1 : 2)
  return [...cards].sort((a, b) => rank(a.attention.kind) - rank(b.attention.kind) || a.attention.createdAt - b.attention.createdAt)
}

/* ───────────────────────── Borde vivo ───────────────────────── */

export type EdgeItem =
  | { kind: 'missions'; rings: { missionId: string; label: string; pct: number; waiting: boolean; icon: InboxCard['icon']; activity?: MissionActivity }[] }
  /** Solo misiones que esperan al usuario y ninguna trabajando: pestaña mínima con un punto en el acento (sin anillos que giren). */
  | { kind: 'dot' }
  | { kind: 'flash'; routineId: string; text: string; delta?: string; tone: 'up' | 'down' | 'neutral'; badge: string }
  | { kind: 'mode' }

/** Modo de avisos que se cambia desde el borde. Se guarda en UserProfile.prefs.notifications. */
export type NotifyMode = 'all' | 'important' | 'none'

/** Qué enseña el borde ahora mismo. Como mucho UNA cosa; la prioridad es: flash (5 s) > misiones en curso. */
export function edgeNow(input: { flash?: Extract<EdgeItem, { kind: 'flash' }>; running: Extract<EdgeItem, { kind: 'missions' }>['rings']; route: string }): EdgeItem | null {
  if (input.route.startsWith('/m/') || input.route.startsWith('/a/')) return null // dentro de una misión o un artefacto no se muestra
  if (input.flash) return input.flash
  // Misiones largas: lo que espera a un tercero o duerme no ocupa el borde; solo lo que trabaja (anillos) o lo que te espera (punto).
  const working = input.running.filter((r) => !r.activity || r.activity === 'working')
  if (working.length) return { kind: 'missions', rings: working.slice(0, 3) }
  if (input.running.some((r) => r.activity === 'blocked' || r.waiting)) return { kind: 'dot' }
  return null
}

/* ───────────────────────── Artefactos v2.1 ───────────────────────── */

export type ArtifactKindV21 = 'report' | 'pdf' | 'doc' | 'sheet' | 'canvas' | 'site' | 'image'

export type SharePerm = 'view' | 'comment' | 'edit'

export type Collaborator = {
  uid?: string
  email: string
  name: string
  color: string // color del cursor, uno de COLLAB_COLORS
  perm: SharePerm
  /** Nexo aparece como colaborador con id 'nexo'. */
  isNexo?: boolean
}

export const COLLAB_COLORS = ['#7C5CFA', '#0E9F6E', '#2563EB', '#DB2777', '#D97706', '#0891B2'] as const

export type ArtifactV21 = {
  id: string
  kind: ArtifactKindV21
  title: string
  version: number
  missionId?: string
  routineId?: string
  palette: Palette
  collaborators: Collaborator[]
  link: { enabled: boolean; perm: SharePerm; expiresAt?: number }
  updatedAt: number
}

/** Lo que el usuario ha señalado antes de pedir un cambio. Viaja con el mensaje y se pinta como chip sobre el compositor. */
export type ArtifactSelection =
  | { kind: 'pdf'; page: number; blockId: string; label: string } // «Página 3 · Tabla de fases»
  | { kind: 'doc'; from: number; to: number; text: string; label: string }
  | { kind: 'sheet'; sheet: string; range: string; label: string } // «Columna E», «D9»
  | { kind: 'canvas'; nodeIds: string[]; label: string } // «Título del cartel»

export function selectionChip(sel: ArtifactSelection): string {
  return sel.label
}

/* ── PDF ── */

export type PdfTemplate = 'proposal' | 'report' | 'itinerary' | 'invoice' | 'cv' | 'guide'

export type PdfBlock =
  | { id: string; type: 'cover'; eyebrow: string; title: string; subtitle: string }
  | { id: string; type: 'section_header'; number: string; title: string }
  | { id: string; type: 'heading'; text: string }
  | { id: string; type: 'paragraph'; text: string }
  | { id: string; type: 'kpis'; items: { value: string; label: string }[] }
  | { id: string; type: 'table'; columns: string[]; rows: string[][]; totalRow?: string[] }
  | { id: string; type: 'bar_chart'; title: string; bars: { label: string; value: number; highlight?: boolean }[] }
  | { id: string; type: 'callouts'; items: { value: string; label: string; accent?: boolean }[] }
  | { id: string; type: 'toc' }
  | { id: string; type: 'image'; url: string; caption?: string }
  | { id: string; type: 'page_break' }

export type PdfSpec = {
  template: PdfTemplate
  palette: Palette
  size: 'A4' | 'Letter'
  orientation: 'portrait' | 'landscape'
  brand?: { name: string; logoUrl?: string }
  footer: string // «Propuesta · Hotel Sol»
  blocks: PdfBlock[]
}

/* ── Documento colaborativo ── */

/** El documento se guarda como estado Yjs (binario) y se sirve como ProseMirror JSON para lectura. */
export type DocMeta = { artifactId: string; wordCount: number; tasks: DocTask[] }

/** Una tarea con @persona en el documento crea un recordatorio para esa persona (si es el titular) o le avisa por correo. */
export type DocTask = { id: string; text: string; assignee?: string; done: boolean; reminderId?: string }

/** Propuesta de Nexo sobre un documento: no cambia nada hasta que el usuario la acepta. */
export type EditProposal = {
  id: string
  artifactId: string
  summary: string // «Más claro y con la fecha nueva»
  /** Reemplazos sobre el texto en el momento de proponer. */
  changes: { from: number; to: number; insert: string }[]
  state: 'proposed' | 'accepted' | 'rejected' | 'stale'
  createdAt: number
}

/* ── Hoja de cálculo ── */

export type CellValue = string | number | boolean | null

export type Cell = { v: CellValue; f?: string; fmt?: 'eur' | 'pct' | 'int' | 'dec2' | 'date' | 'text'; style?: { bold?: boolean; tone?: 'bad' | 'ok' | 'accent' } }

export type SheetTab = { id: string; name: string; frozenRows: number; cells: Record<string, Cell>; cols: { width: number }[] }

export type SheetOp =
  | { op: 'set'; tab: string; a1: string; cell: Cell }
  | { op: 'insert_col'; tab: string; at: string; header: string }
  | { op: 'cond_format'; tab: string; range: string; rule: { type: 'gt' | 'lt'; value: number }; tone: 'bad' | 'ok' | 'accent' }
  | { op: 'add_chart'; tab: string; range: string; type: 'bar' | 'line' | 'donut'; anchor: string }
  | { op: 'add_tab'; name: string }

/** Grupo de operaciones de Nexo: se aplica de golpe y se deshace de golpe. */
export type SheetChange = { id: string; summary: string; ops: SheetOp[]; at: number; by: 'nexo' | string }

/** «D9» → { col: 3, row: 8 } (base 0). */
export function parseA1(a1: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(a1.toUpperCase())
  if (!m) throw new Error(`Referencia no válida: ${a1}`)
  let col = 0
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64)
  const row = Number(m[2])
  if (!Number.isSafeInteger(col) || !Number.isSafeInteger(row) || row < 1) throw new Error(`Referencia no válida: ${a1}`)
  return { col: col - 1, row: row - 1 }
}

/* ── Lienzo ── */

export type CanvasNode = {
  id: string
  type: 'frame' | 'text' | 'rect' | 'ellipse' | 'image' | 'halftone' | 'group'
  name: string
  parentId?: string
  x: number
  y: number
  w: number
  h: number
  rotation?: number
  fill?: string
  opacity?: number
  radius?: number
  text?: { content: string; font: 'Inter' | 'Inter Tight'; size: number; weight: 400 | 500 | 600 | 700; lineHeight: number; letterSpacing: number; color: string; align: 'left' | 'center' | 'right' }
  image?: { url: string; fit: 'cover' | 'contain' }
  /** Solo frames: tamaño de exportación real. */
  preset?: 'a4' | 'post_1_1' | 'story_9_16' | 'slide_16_9' | 'custom'
  locked?: boolean
}

export type CanvasPatch = { id: string; summary: string; by: 'nexo' | string; set: { nodeId: string; props: Partial<CanvasNode> }[]; add: CanvasNode[]; remove: string[]; at: number }

/* ── Exportación ── */

export type ExportFormat = 'pdf' | 'docx' | 'md' | 'xlsx' | 'csv' | 'png' | 'jpg' | 'gdocs' | 'gsheets' | 'link'

export type ExportJob = { id: string; artifactId: string; version: number; format: ExportFormat; state: 'queued' | 'running' | 'ready' | 'failed'; href?: string; error?: string }

/** Qué exportaciones ofrece cada tipo, en este orden. */
export const EXPORTS: Record<ArtifactKindV21, ExportFormat[]> = {
  report: ['pdf', 'link'],
  pdf: ['pdf', 'link', 'docx'],
  doc: ['pdf', 'docx', 'gdocs', 'md'],
  sheet: ['xlsx', 'gsheets', 'pdf', 'csv'],
  canvas: ['png', 'jpg', 'pdf', 'link'],
  site: ['link'],
  image: ['png', 'jpg'],
}

/** Enviar a otra persona siempre pide OK; descargar o copiar enlace, no. */
export function exportNeedsApproval(action: { type: 'download' } | { type: 'link' } | { type: 'send'; to: string }): boolean {
  return action.type === 'send'
}

/* ───────────────────────── Eventos nuevos del stream ───────────────────────── */

type Base = { seq: number; at: number }

export type V21StreamEvent = Base & (
  | { type: 'mission.display'; missionId: string; display: MissionDisplay; template?: TemplateId }
  | { type: 'ficha.updated'; ficha: Ficha }
  | { type: 'section.updated'; missionId: string; section: FichaSection }
  | { type: 'plan.updated'; plan: Plan }
  | { type: 'line.updated'; line: LiveLine }
  | { type: 'inbox.updated'; cards: InboxCard[] }
  | { type: 'edge.flash'; item: Extract<EdgeItem, { kind: 'flash' }> }
  | { type: 'artifact.updated'; artifact: ArtifactV21 }
  | { type: 'doc.proposal'; proposal: EditProposal }
  | { type: 'sheet.change'; artifactId: string; change: SheetChange }
  | { type: 'canvas.patch'; artifactId: string; patch: CanvasPatch }
  | { type: 'canvas.cursor'; artifactId: string; by: 'nexo'; x: number; y: number; nodeId?: string }
  | { type: 'export.ready'; job: ExportJob }
  | { type: 'mission.activity'; missionId: string; activity: MissionActivity; headline: string; nextCheckAt?: number }
  | { type: 'mission.wait'; wait: MissionWait }
  | { type: 'mission.milestone'; missionId: string; milestone: Milestone }
  | { type: 'mission.since'; summary: SinceSummary }
  | { type: 'attention.expiry'; attentionId: string; expiry: AttentionExpiry }
  | { type: 'browser.session'; session: BrowserSession }
  | { type: 'browser.frame'; frame: BrowserFrame }
  | { type: 'browser.control'; sessionId: string; control: BrowserControl; by: 'nexo' | 'user' }
  | { type: 'browser.human'; sessionId: string; need: HumanStep; attentionId: string }
  | { type: 'browser.intent'; intent: BrowserIntent }
)

/** Coste visible solo en Gasto mensual. Aquí solo para tipar el resumen de misión. */
export type MissionUsageSummary = Pick<Usage, 'costCents' | 'budgetCents'>


/* ───────────────────────── Misiones largas (horas o días) · ficha 15 ───────────────────────── */

/**
 * Actividad de la misión como un todo. Es lo que dice el subtítulo de la cabecera y la tarjeta de Inicio.
 * working   · Nexo está haciendo algo ahora (rueda o brillo permitidos).
 * waiting   · espera a un tercero o a un evento externo («Esperando a 3 anunciantes»). Sin animación.
 * scheduled · duerme hasta una hora («Reviso a las 13:00»). Sin animación.
 * blocked   · espera al usuario (OK, elección o «Necesito algo»).
 * paused    · pausada por el usuario o por el tope de gasto.
 * done      · terminada.
 */
export type MissionActivity = 'working' | 'waiting' | 'scheduled' | 'blocked' | 'paused' | 'done'

/** Qué despierta a una misión dormida. Cualquiera de la lista la despierta. */
export type WakeTrigger =
  | { type: 'time'; at: number }
  | { type: 'email'; threadId?: string; fromDomain?: string }
  | { type: 'webhook'; key: string }
  | { type: 'attention'; attentionId: string }
  | { type: 'price'; watchId: string; below?: number; above?: number }
  | { type: 'file'; uploadSlot: string }

/** Una espera abierta. La crea la herramienta del agente `wait_until`. */
export type MissionWait = {
  id: string
  missionId: string
  stepId?: string
  kind: 'event' | 'time' | 'user'
  /** Texto visible, en lenguaje del usuario: «Esperando a 3 anunciantes», «Esperando a Iberia». */
  reason: string
  /** A quién se espera, si aplica: «Fincas Olid, Tecnocasa y un particular». */
  who?: string
  since: number
  /** Próxima revisión aunque no llegue nada (poll de seguridad). Obligatorio si kind = 'event'. */
  nextCheckAt?: number
  /** Expectativa honesta. NUNCA una duración inventada: «normalmente hoy», «plazo legal 30 días». */
  expected?: { text: string; by?: number }
  wakeOn: WakeTrigger[]
  resolvedAt?: number
  /** Si se cumple `by` sin respuesta: qué hace Nexo. */
  onTimeout?: { action: 'remind_third_party' | 'try_alternative' | 'ask_user' | 'give_up'; label: string }
}

/** Hito: lo único que dispara un aviso en el modo «Por hitos». */
export type Milestone = { id: string; text: string; at: number; tone: 'ok' | 'bad' | 'info' }

/** Caducidad de un OK / elección. Todo AttentionItem de una misión larga DEBE tenerla. */
export type AttentionExpiry = {
  expiresAt: number
  /** Por qué caduca, visible: «La agencia mantiene la visita hasta las 20:00». */
  reason: string
  /** Un único recordatorio. Por defecto 2 h antes (o a la mitad si quedan menos de 4 h). */
  remindAt?: number
  /** Lo que hace Nexo si no contestas. NUNCA envía, paga ni publica (ver safeDefault). */
  onExpire: { action: 'let_go' | 'decline' | 'skip_step' | 'pause_mission'; label: string }
}

/** Acción por defecto segura: si alguien propone algo que gasta o envía, se degrada a dejarlo pasar. */
export function safeDefault(a: string): AttentionExpiry['onExpire']['action'] {
  return a === 'decline' || a === 'skip_step' || a === 'pause_mission' ? a : 'let_go'
}

export function defaultRemindAt(createdAt: number, expiresAt: number): number | undefined {
  const left = expiresAt - createdAt
  if (left <= 30 * 60_000) return undefined
  return left < 4 * 3_600_000 ? createdAt + Math.round(left / 2) : expiresAt - 2 * 3_600_000
}

/** Resumen «Mientras no estabas»: se calcula en servidor al abrir la misión si hubo hitos desde la última visita. */
export type SinceSummary = { missionId: string; fromAt: number; items: Milestone[]; seenAt?: number; throughSeq?: number }

export function buildSince(missionId: string, milestones: Milestone[], lastSeenAt: number, max = 4): SinceSummary | null {
  const items = milestones.filter((m) => m.at > lastSeenAt).sort((a, b) => (a.tone === 'bad' ? -1 : 0) - (b.tone === 'bad' ? -1 : 0) || a.at - b.at)
  return items.length ? { missionId, fromAt: lastSeenAt, items: items.slice(0, max) } : null
}

/** Preferencias de la misión que se fijan al proponer el plan (y se pueden cambiar luego). */
export type LongMissionPrefs = {
  notify: 'milestones' | 'needs_me' | 'all'
  /** Horas de silencio en la zona del usuario, «HH:MM». Por defecto 22:00–08:00. */
  quiet: { start: string; end: string }
  /** Tope de gasto en céntimos. Por defecto 300. Al 100 % la misión se pausa y crea un OK «¿Sigo hasta X €?». */
  budgetCents: number
}

export const LONG_DEFAULTS: LongMissionPrefs = { notify: 'milestones', quiet: { start: '22:00', end: '08:00' }, budgetCents: 300 }

/** Una misión pasa a «larga» si se espera que dure más de 30 min o si abre su primera espera externa. */
export function isLongMission(input: { estimatedSeconds?: number; openWaits: number }): boolean {
  return (input.estimatedSeconds ?? 0) > 1800 || input.openWaits > 0
}

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }

/** ¿Está `minuteOfDay` dentro de las horas de silencio? Soporta tramos que cruzan medianoche. */
export function inQuietHours(minuteOfDay: number, quiet: LongMissionPrefs['quiet']): boolean {
  const s = toMin(quiet.start), e = toMin(quiet.end)
  return s <= e ? minuteOfDay >= s && minuteOfDay < e : minuteOfDay >= s || minuteOfDay < e
}

/**
 * Cuándo entregar un aviso push. Devuelve 'now' o los minutos que faltan hasta el fin del silencio (se agrupa en el resumen de la mañana).
 * Una caducidad en menos de 60 min atraviesa el silencio solo si el usuario lo activó (allowUrgent).
 */
export function deliverAt(minuteOfDay: number, quiet: LongMissionPrefs['quiet'], opts: { expiresInMin?: number; allowUrgent?: boolean } = {}): 'now' | { inMin: number } {
  if (!inQuietHours(minuteOfDay, quiet)) return 'now'
  if (opts.allowUrgent && opts.expiresInMin !== undefined && opts.expiresInMin < 60) return 'now'
  const e = toMin(quiet.end)
  return { inMin: (e - minuteOfDay + 1440) % 1440 }
}

/** Qué avisos genera cada evento según el modo. El OK, la elección y el bloqueo siempre avisan. */
export function shouldPush(mode: LongMissionPrefs['notify'], ev: 'milestone' | 'attention' | 'done' | 'progress'): boolean {
  if (ev === 'attention' || ev === 'done') return true
  if (ev === 'milestone') return mode !== 'needs_me'
  return mode === 'all'
}

/** Estado del gasto: aviso al 80 %, parada al 100 %. */
export function budgetGate(costCents: number, budgetCents: number): 'ok' | 'warn' | 'stop' {
  if (costCents >= budgetCents) return 'stop'
  return costCents >= budgetCents * 0.8 ? 'warn' : 'ok'
}

/** Actividad de la misión a partir de sus pasos, esperas y avisos abiertos. Prioridad: blocked > working > scheduled > waiting. */
export function activityOf(input: { steps: WorkState[]; openWaits: Pick<MissionWait, 'kind'>[]; openAttention: number; paused?: boolean }): MissionActivity {
  if (input.paused) return 'paused'
  if (input.openAttention > 0 || input.steps.includes('waiting_user')) return 'blocked'
  if (input.steps.includes('working')) return 'working'
  if (input.steps.length && input.steps.every((s) => s === 'done' || s === 'skipped')) return 'done'
  if (input.openWaits.some((w) => w.kind === 'event') || input.steps.includes('waiting_external')) return 'waiting'
  if (input.openWaits.length || input.steps.includes('scheduled')) return 'scheduled'
  return 'working'
}

/** Edad visible: «hace 25 min», «hace 3 h», «día 2», «día 9». Sustituye al tiempo estimado en misiones largas. */
export function missionAge(startedAt: number, now: number): string {
  const min = Math.floor((now - startedAt) / 60_000)
  if (min < 60) return `hace ${Math.max(1, min)} min`
  if (min < 12 * 60) return `hace ${Math.floor(min / 60)} h`
  return `día ${Math.floor(min / 1440) + 1}`
}

/** Punto de control: lo que se guarda tras cada paso para que la misión sobreviva a horas de espera sin proceso vivo. */
export type MissionCheckpoint = {
  missionId: string
  rev: number
  plan?: Plan
  ficha?: Ficha
  openWaits: MissionWait[]
  milestones: Milestone[]
  /** Contexto compactado del principal (resumen + hechos clave). Nunca el historial completo. */
  context: { summary: string; facts: Record<string, string>; tokens: number }
  prefs: LongMissionPrefs
  costCents: number
  lastSeenAt: number
  updatedAt: number
}


/* ───────────────────────── Navegador en vivo y toma de control · ficha 16 ───────────────────────── */

/** Quién maneja el navegador. 'user' = toma de control: el modelo NO recibe imágenes, DOM ni teclas. */
export type BrowserControl = 'nexo' | 'user' | 'paused'

export type BrowserSession = {
  id: string
  missionId: string
  /** Dominio visible (displayDomain). Nunca la URL completa en la interfaz. */
  domain: string
  control: BrowserControl
  /** Vista en directo: WebRTC (preferido) o screencast JPEG por SSE como alternativa. Token corto, de un solo uso. */
  live?: { transport: 'webrtc' | 'screencast'; token: string; expiresAt: number }
  /** Sesión del sitio guardada (cookies cifradas) para no volver a pedir login. */
  saved?: { domain: string; until: number }
  /** Frase de lo que hace ahora: «Abriendo “Mi tarifa”». */
  caption?: string
  step: number
  startedAt: number
}

/** Fotograma saneado para la tarjeta y el historial de pasos (no para la vista en directo). */
export type BrowserFrame = {
  sessionId: string
  step: number
  at: number
  /** URL firmada de un JPEG en GCS. Los campos de contraseña y código salen tapados (redacted). */
  imageUrl: string
  w: number
  h: number
  cursor?: { x: number; y: number }
  highlight?: { x: number; y: number; w: number; h: number }
  caption: string
  redacted: boolean
}

/** Lo que solo puede hacer la persona. Nexo pausa y pide ayuda; nunca intenta sortearlo. */
export type HumanStep = 'login' | 'otp' | 'captcha' | 'consent' | 'payment_details' | 'unknown'

export const HUMAN_COPY: Record<HumanStep, { title: (domain: string) => string; primary: string }> = {
  login: { title: (d) => `Entra tú en tu cuenta de ${d}. Yo no veo ni guardo lo que escribas.`, primary: 'Entrar yo' },
  otp: { title: (d) => `${d} te ha mandado un código. Escríbelo aquí:`, primary: 'Enviar código' },
  captcha: { title: (d) => `${d} quiere comprobar que eres una persona. Hazlo tú y sigo yo.`, primary: 'Hacerlo yo' },
  consent: { title: (d) => `${d} pide que aceptes unas condiciones. Léelas y decide tú.`, primary: 'Revisar' },
  payment_details: { title: (d) => `Para pagar en ${d} hay que poner los datos de la tarjeta. Ponlos tú.`, primary: 'Poner los datos' },
  unknown: { title: (d) => `Me he atascado en ${d}. ¿Me echas una mano?`, primary: 'Tomar el control' },
}

/** Intención con efecto: lo ÚNICO del navegador que crea un OK. Se detecta antes del clic, no por la petición de red. */
export type BrowserIntent = {
  id: string
  sessionId: string
  kind: 'submit' | 'purchase' | 'send' | 'publish' | 'delete' | 'change_account'
  domain: string
  /** Texto literal del botón que se va a pulsar: «Confirmar cambio». */
  buttonLabel: string
  /** En segunda persona, con importe y condiciones: «Pasas a Tarifa Noche desde el 1 de enero». */
  summary: string
  amountCents?: number
  frame: BrowserFrame
  attentionId: string
}

/** Palabras del botón o del formulario que convierten un clic en intención con efecto. */
const EFFECT_WORDS = /\b(confirmar|pagar|comprar|enviar|publicar|contratar|eliminar|borrar|darse de baja|cancelar suscripci[oó]n|firmar|aceptar y pagar|reservar|tramitar|solicitar)\b/i

/**
 * Clasifica una acción del agente en el navegador.
 * - 'allow'  · navegar, leer, rellenar campos, abrir menús, aceptar/rechazar cookies, desplazarse.
 * - 'intent' · pulsar algo con efecto (EFFECT_WORDS o envío de un formulario con importe) → BrowserIntent + OK.
 * - 'human'  · campo de contraseña, código o tarjeta, o un captcha → HumanStep.
 * Las peticiones de red (XHR/fetch/beacons) NUNCA pasan por aquí ni generan OK.
 */
export function classifyBrowserAction(a: {
  type: 'navigate' | 'click' | 'type' | 'select' | 'scroll' | 'submit'
  targetText?: string
  inputType?: string
  autocomplete?: string
  hasCaptcha?: boolean
  formHasAmount?: boolean
}): 'allow' | 'intent' | 'human' {
  if (a.hasCaptcha) return 'human'
  if (a.type === 'type' || a.type === 'select') {
    const sens = a.inputType === 'password' || /one-time-code|cc-|current-password|new-password/.test(a.autocomplete ?? '')
    return sens ? 'human' : 'allow'
  }
  if (a.type === 'click' || a.type === 'submit') {
    if (a.targetText && /cookies?/i.test(a.targetText)) return 'allow'
    if ((a.targetText && EFFECT_WORDS.test(a.targetText)) || (a.type === 'submit' && a.formHasAmount)) return 'intent'
  }
  return 'allow'
}

/** Hosts de analítica y telemetría: se bloquean en el proxy de salida, sin preguntar ni mostrar nada. */
export const TELEMETRY_HOSTS = ['dynatrace.com', 'google-analytics.com', 'googletagmanager.com', 'doubleclick.net', 'hotjar.com', 'segment.io', 'newrelic.com', 'nr-data.net', 'datadoghq.com', 'clarity.ms', 'facebook.net', 'adobedtm.com', 'omtrdc.net', 'demdex.net'] as const

export function isTelemetryHost(host: string): boolean {
  const h = host.toLowerCase()
  return TELEMETRY_HOSTS.some((t) => h === t || h.endsWith('.' + t))
}

const TWO_LEVEL = new Set(['co.uk', 'com.ar', 'com.mx', 'com.br', 'com.au', 'co.jp', 'gob.es', 'org.es', 'com.es', 'nom.es', 'edu.es'])

/** Dominio visible: «https://t3.movistar.es/segu-loginApp/» → «movistar.es». Nunca ruta, query ni subdominio técnico. */
export function displayDomain(url: string): string {
  let host: string
  try { host = new URL(url).hostname } catch { host = url.replace(/^[a-z]+:\/\//i, '').split(/[/?#:]/)[0] }
  const parts = host.toLowerCase().replace(/\.$/, '').split('.')
  if (parts.length <= 2) return parts.join('.')
  const last2 = parts.slice(-2).join('.')
  return TWO_LEVEL.has(last2) ? parts.slice(-3).join('.') : last2
}

/** Relevo de un código de un solo uso: va del usuario al navegador por el servidor; el modelo solo recibe «código introducido». */
export type OtpRelay = { attentionId: string; sessionId: string; length: number; expiresAt: number; channel: 'sms' | 'email' | 'app'; hint?: string }

/** Lo que el agente recibe al devolverle el control: nunca valores de campos sensibles ni lo que hizo el usuario tecla a tecla. */
export type ControlReturned = { sessionId: string; domain: string; loggedIn: boolean; changedPage: boolean; note: string }
