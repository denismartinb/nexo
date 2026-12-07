// Nexo v2 · contratos nuevos. Amplían starter/contracts/events.ts (CONTRACT_VERSION 1) del paquete nexo-plan.
// Destino en el repo: packages/contracts/src/v2.ts, reexportado desde packages/contracts/src/index.ts
// Regla: añadir tipos o campos opcionales es compatible; cambiar o quitar exige subir CONTRACT_VERSION.

import type { Artifact, AttentionItem, MissionState, Usage } from './events.js'

export const CONTRACT_VERSION_V2 = 2

/* ───────────────────────── Preferencias y perfil ───────────────────────── */

export type Palette = 'brisa' | 'grafito' | 'musgo'
export type ThemeMode = 'system' | 'light' | 'dark'

export type UserProfile = {
  uid: string
  /** Nombre visible. El saludo usa la primera palabra. */
  displayName: string
  /** URL firmada de lectura (≤ 1 h) de la foto recortada a 512×512 webp. Sin foto → undefined y se pintan iniciales. */
  photoUrl?: string
  prefs: {
    palette: Palette
    mode: ThemeMode
    locale: 'es-ES'
    timezone: string // IANA, p. ej. 'Europe/Madrid'
    notifications: 'all' | 'important' | 'none'
  }
  updatedAt: number
}

/** Iniciales del avatar: primera letra de las dos primeras palabras, en mayúsculas. «Denis Martín Barroso» → «DM». «Ana» → «A». */
export function initialsOf(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map((p) => p[0]!.toLocaleUpperCase('es-ES')).join('') || '·'
}

/* ───────────────────────── Misiones: agente principal + subagentes ───────────────────────── */

/** Estado visible de un subagente. Coincide con los grupos de la pantalla Subagentes y con el glifo de estado. */
export type SubagentState = 'queued' | 'running' | 'waiting_user' | 'ready_for_review' | 'done' | 'failed' | 'cancelled'

/** Agrupación de la UI: el orden de los grupos en pantalla es este. */
export type SubagentGroup = 'waiting_user' | 'running' | 'ready_for_review' | 'done'

export function groupOf(s: SubagentState): SubagentGroup {
  switch (s) {
    case 'waiting_user': return 'waiting_user'
    case 'queued':
    case 'running': return 'running'
    case 'ready_for_review': return 'ready_for_review'
    default: return 'done' // done, failed y cancelled se listan en «Resuelto»; failed lleva chip de error
  }
}

export type Subagent = {
  id: string
  missionId: string
  /** Nombre corto que ve el usuario: «Vuelos», «Hotel». ≤ 24 caracteres. */
  name: string
  /** Título de la tarea: «Buscar vuelos Madrid–Lisboa». */
  title: string
  /** El encargo literal que le dio el agente principal. Se muestra en la tarjeta discontinua del detalle. */
  brief: string
  state: SubagentState
  /** Frase de estado de una línea: «Comparando 3 aerolíneas para el 19–23 de diciembre». */
  phrase: string
  steps: { id: string; title: string; state: 'pending' | 'active' | 'done' | 'waiting_user' | 'failed' }[]
  artifactIds: string[]
  /** Si el subagente necesita una aprobación, el id del AttentionItem que vive en el hilo principal. */
  attentionId?: string
  usage: Pick<Usage, 'costCents'>
  startedAt: number
  updatedAt: number
  finishedAt?: number
}

/** Mensaje del hilo principal. El usuario SOLO escribe aquí. */
export type MainThreadItem =
  | { kind: 'user'; id: string; text: string; at: number; attachments?: { name: string; href: string }[] }
  | { kind: 'assistant'; id: string; markdown: string; at: number; streaming?: boolean }
  /** Tarjeta de delegación: se crea una vez por misión (o por ronda de delegación) y se ACTUALIZA en sitio. */
  | { kind: 'delegation'; id: string; subagentIds: string[]; at: number }
  | { kind: 'artifact'; id: string; artifactId: string; at: number }
  | { kind: 'attention'; id: string; attentionId: string; at: number }
  /** Línea viva «Comparando vuelos y buscando mesa…». Única, siempre al final, desaparece cuando nada corre. */
  | { kind: 'working'; id: string; phrase: string; at: number }

export type MissionV2 = {
  id: string
  chatId: string
  title: string
  state: MissionState
  origin: 'user' | 'routine'
  routineId?: string
  subagentIds: string[]
  artifactIds: string[]
  attentionOpen: number
  /** Para el mosaico: «2 de 5 subagentes listos». */
  progress: { done: number; total: number }
  usage: Usage
  createdAt: number
  updatedAt: number
}

/* ───────────────────────── Chats (historial) ───────────────────────── */

export type ChatSummary = {
  id: string
  missionId?: string
  title: string
  /** «Nexo: El hotel de Alfama espera tu OK» o «Tú: …». Prefijo según el autor del último mensaje. */
  lastLine: string
  lastAt: number
  hasRunningWork: boolean
  /** Borrado suave: se oculta al instante y se purga a los 30 días. */
  deletedAt?: number
}

/* ───────────────────────── Rutinas y resultados ───────────────────────── */

export type RoutineTrigger =
  | { type: 'interval'; minutes: 10 | 15 | 30 | 60 | 180 | 360 | 720 } // mínimo 10 min
  | { type: 'daily'; time: string } // 'HH:mm' en prefs.timezone
  | { type: 'weekly'; weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7; time: string }
  | { type: 'cron'; expr: string } // «Otra…»: solo la crea Nexo a partir de lenguaje natural

export type NotifyRule =
  | { type: 'always' }
  | { type: 'change'; percent: number } // «Solo si cambia más de un 2 %», respecto al último valor NOTIFICADO
  | { type: 'threshold'; op: 'above' | 'below'; value: number }
  | { type: 'never' }

/** Forma del resultado que produce la rutina. La decide Nexo al crearla y define la tarjeta de Novedades. */
export type ResultShape = 'metric' | 'summary' | 'artifact'

export type Routine = {
  id: string
  uid: string
  title: string // «Comprobar el precio del bitcoin»
  instruction: string // texto editable «Qué tiene que hacer»
  trigger: RoutineTrigger
  notify: NotifyRule
  shape: ResultShape
  display?: import('./routine-displays.js').RoutineDisplay
  /** Solo shape='metric'. */
  metric?: { label: string; unit: string; decimals: number; deltaWindowHours: number }
  /** Solo shape='artifact': el artefacto ÚNICO al que cada ejecución añade una versión. */
  artifactId?: string
  enabled: boolean
  nextRunAt?: number
  lastRunAt?: number
  lastResultId?: string
  /** Fallos seguidos. A los 3 se pausa sola y aparece en Novedades como error. */
  failures: number
  budgetCentsPerRun: number
  createdAt: number
  updatedAt: number
}

export type RoutineResult = {
  id: string
  routineId: string
  at: number
  status: 'ok' | 'failed'
  /** Si este resultado disparó notificación según NotifyRule. */
  notified: boolean
  /** Para el punto «Nuevo» de Novedades. */
  seenAt?: number
} & (
  | { shape: 'metric'; value: number; unit: string; deltaPct?: number; series: { t: number; v: number }[]; source?: { title: string; url: string } }
  | { shape: 'summary'; headline: string; body: string; data?: import('./routine-displays.js').RoutineDisplayResult }
  | { shape: 'artifact'; headline: string; body: string; artifactId: string; version: number }
  | { shape: 'error'; message: string; retryable: boolean }
)

export type Reminder = {
  id: string
  text: string
  dueAt: number
  /** true si dueAt es hoy y quedan < 6 h: chip en color de acento. */
  urgent: boolean
  doneAt?: number
}

/* ───────────────────────── Artefactos versionados ───────────────────────── */

export type ArtifactVersion = {
  artifactId: string
  version: number
  createdAt: number
  /** Quién la generó: la misión o la rutina. Alimenta la línea «Generado por la rutina…». */
  provenance: { type: 'mission'; missionId: string; subagentId?: string } | { type: 'routine'; routineId: string; resultId: string }
  /** HTML autocontenido o JSON de documento, servido con CSP estricta en un iframe sandbox. */
  href: string
  pdfHref?: string
}

export type ArtifactV2 = Artifact & { versions: number; latest: ArtifactVersion }

/* ───────────────────────── Eventos nuevos del stream ───────────────────────── */

type Base = { seq: number; at: number }

export type V2StreamEvent = Base & (
  | { type: 'subagent.updated'; missionId: string; subagent: Subagent }
  | { type: 'thread.item'; missionId: string; item: MainThreadItem }
  | { type: 'thread.item.removed'; missionId: string; itemId: string }
  | { type: 'routine.updated'; routine: Routine }
  | { type: 'routine.result'; result: RoutineResult }
  | { type: 'reminder.updated'; reminder: Reminder }
  | { type: 'reminder.removed'; reminderId: string }
  | { type: 'chat.updated'; chat: ChatSummary }
  | { type: 'chat.removed'; chatId: string }
  | { type: 'profile.updated'; profile: UserProfile }
  | { type: 'artifact.version'; artifact: ArtifactV2 }
  | { type: 'attention.v2'; item: AttentionItem & { subagentId?: string } }
)

/* ───────────────────────── Utilidades de presentación (puras, con tests) ───────────────────────── */

/** «hace 3 min», «hace 2 h», «hoy, 9:00», «ayer», «jue», «2 dic». Siempre en prefs.timezone. */
export type RelativeTimeFormatter = (at: number, now: number, tz: string) => string

/** Formato de métrica: es-ES, separador de miles «.», decimales «,», unidad tras espacio fino: «87.412 €». */
export function formatMetric(value: number, unit: string, decimals = 0): string {
  const n = new Intl.NumberFormat('es-ES', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: 'always' } as unknown as Intl.NumberFormatOptions).format(value)
  return unit ? `${n} ${unit}` : n
}

/** «+1,8 % en 24 h» / «−0,1 %» (signo menos tipográfico U+2212). */
export function formatDelta(pct: number, windowHours?: number): string {
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '±'
  const n = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(pct))
  return `${sign}${n} %` + (windowHours ? ` en ${windowHours} h` : '')
}

/** ¿Debe notificar este resultado? Puro: se prueba con tabla de casos. */
export function shouldNotify(rule: NotifyRule, value: number | undefined, lastNotifiedValue: number | undefined): boolean {
  switch (rule.type) {
    case 'always': return true
    case 'never': return false
    case 'threshold':
      if (value === undefined) return false
      return rule.op === 'above' ? value > rule.value : value < rule.value
    case 'change':
      if (value === undefined) return false
      if (lastNotifiedValue === undefined || lastNotifiedValue === 0) return true
      return Math.abs((value - lastNotifiedValue) / lastNotifiedValue) * 100 > rule.percent
  }
}
