// Banderas de Nexo v2.2 (P02). Todo lo que cambia el comportamiento del agente nace detrás de una bandera
// y primero en sombra: se calcula y se registra, pero no actúa.
//
// Precedencia (la primera que diga algo gana):
//   1. NEXO_FLAGS_KILL (entorno): apagado inmediato, sin despliegue de código ni lectura de Firestore.
//   2. Firestore, documento del usuario.
//   3. Firestore, documento global (`_global`).
//   4. NEXO_FLAGS (entorno): «router.shadow=shadow,email.self=on».
//   5. Valor por defecto del registro (siempre `off` salvo que el plan diga otra cosa).
// La lectura de Firestore se cachea FLAG_TTL_MS; un apagado global tarda como mucho eso en surtir efecto,
// y NEXO_FLAGS_KILL surte efecto en el siguiente arranque o al instante en los procesos que relean el entorno.
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import type { RoleOverrides } from '../../packages/contracts/src/router.ts'
import type { Config } from './config.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'

export const FLAG_MODES = ['off', 'shadow', 'on'] as const
export type FlagMode = (typeof FLAG_MODES)[number]

/** Registro único. El PR del plan que la introduce y si admite sombra. */
export const FLAGS = {
  'engine.runner': { pr: 'P05', shadow: false, about: 'El Runner es el motor por defecto; Legacy queda en solo lectura' },
  'broker.multi': { pr: 'P06', shadow: true, about: 'Modelo y esfuerzo por llamada con lista permitida' },
  'verify.block': { pr: 'P08', shadow: true, about: 'Sin aprobación del verificador no hay «Hecho»' },
  'web.render': { pr: 'P09', shadow: true, about: 'Leer con JavaScript (solo lectura) las páginas que se construyen en el navegador' },
  'extract.matrix': { pr: 'P11', shadow: true, about: 'Matriz restricción a restricción (offers_check) y datos estructurados de las páginas' },
  'dates.rule': { pr: 'P10', shadow: true, about: 'Fecha de hoy, regla única de fechas y supuestos en la ficha' },
  'router.shadow': { pr: 'P14', shadow: true, about: '/v1/route registra su decisión sin cambiar el destino' },
  'router.live': { pr: 'P15', shadow: false, about: 'Inicio sigue en la misión que decide el enrutador' },
  'email.self': { pr: 'P16', shadow: true, about: 'Email al propio usuario sin OK, destinatario fijado en el servidor' },
  'routine.state': { pr: 'P17', shadow: true, about: 'Rutina con estado: plan congelado, mediciones, modelo por pickModel y tope por ejecución' },
  'routine.unattended': { pr: 'P18', shadow: true, about: 'Rutinas que corren sin pedir «Empezar»' },
  // Sin sombra: es una herramienta nueva que solo lee; apagada, el agente ni la ve.
  // Sin sombra: herramienta nueva de solo lectura; apagada, el agente ni la ve.
  'github.read': { pr: 'P20', shadow: false, about: 'GitHub de solo lectura (repo, releases y GitHub Actions) con una GitHub App' },
  'measure.pagespeed': { pr: 'P19', shadow: false, about: 'Herramienta pagespeed: rendimiento real con PageSpeed Insights (laboratorio y campo)' },
  'apps.publish': { pr: 'P21', shadow: false, about: 'Publicar apps generadas en una URL propia' },
  'apps.data': { pr: 'P22', shadow: false, about: 'Backend gestionado por app (Nexo Data)' },
  'design.rubric': { pr: 'P23', shadow: true, about: 'Guía de diseño propia, rúbrica con capturas en claro y oscuro y escáner de marcas' },
  'budget.ok': { pr: 'P24', shadow: true, about: 'Tope por perfil, OK con la cifra antes de empezar y pausa con resumen de lo gastado' },
  'team.live': { pr: 'P25', shadow: true, about: 'Un hilo por papel, cada uno con su modelo' },
  // Sin sombra: cambia la pantalla (Equipo y Calidad). La Calidad elige el modelo de la misión desde que se enciende.
  'team.ui': { pr: 'P27', shadow: false, about: 'Ver progreso › Equipo con coste por hilo y modelo, y Ajustes › Calidad (Automática, Máxima, Ahorro)' },
} as const satisfies Record<string, { pr: string; shadow: boolean; about: string }>
export type FlagName = keyof typeof FLAGS
export const FLAG_NAMES = Object.keys(FLAGS) as FlagName[]
export const FLAG_TTL_MS = 10_000
const GLOBAL = '_global'

const flagName = z.enum(FLAG_NAMES as [FlagName, ...FlagName[]])
const flagMode = z.enum(FLAG_MODES)
export const flagInput = z.object({ name: flagName, mode: flagMode.nullable(), scope: z.enum(['user', 'global']).default('user') }).strict()

/** «a=on,b=shadow» o JSON {"a":"on"}. Lo que no se entiende se ignora con aviso, nunca enciende nada. */
export function parseFlagEnv(value: string | undefined, warn: (m: string) => void = () => {}): Partial<Record<FlagName, FlagMode>> {
  if (!value?.trim()) return {}
  let pairs: [string, unknown][]
  try { pairs = Object.entries(JSON.parse(value)) } catch { pairs = value.split(',').map(p => p.split('=').map(s => s.trim()) as [string, string]) }
  const out: Partial<Record<FlagName, FlagMode>> = {}
  for (const [name, mode] of pairs) {
    const n = flagName.safeParse(name), m = flagMode.safeParse(mode)
    if (n.success && m.success) out[n.data] = m.data
    else warn(`Bandera ignorada: ${name}=${String(mode)}`)
  }
  return out
}

export function parseKill(value: string | undefined): Set<FlagName> {
  if (value?.trim() === '*') return new Set(FLAG_NAMES)
  return new Set((value ?? '').split(',').map(s => s.trim()).filter((s): s is FlagName => (FLAG_NAMES as string[]).includes(s)))
}

type Overrides = Partial<Record<FlagName, FlagMode>>
/** P26: prueba de papeles para la batería (un brazo de la comparativa). Caduca sola; nunca vale más de 72 h. */
export type RolesTrial = { arm: string; overrides: RoleOverrides; until: number }
export const ROLES_TRIAL_MAX_MS = 72 * 3_600_000
type Doc = { userId: string; modes: Overrides; updatedAt: number; roles?: RolesTrial }
export type FlagSource = 'kill' | 'user' | 'global' | 'env' | 'default'
export type FlagState = { name: FlagName; mode: FlagMode; source: FlagSource; pr: string; about: string }

export interface FlagBackend {
  read(id: string): Promise<Doc | undefined>
  write(id: string, doc: Doc): Promise<void>
  erase(id: string): Promise<void>
}

export class MemoryFlagBackend implements FlagBackend {
  docs = new Map<string, Doc>()
  async read(id: string) { return this.docs.get(id) }
  async write(id: string, doc: Doc) { this.docs.set(id, structuredClone(doc)) }
  async erase(id: string) { this.docs.delete(id) }
}

class FirestoreFlagBackend implements FlagBackend {
  private collection: FirebaseFirestore.CollectionReference
  constructor(collection: FirebaseFirestore.CollectionReference) { this.collection = collection }
  async read(id: string) { return (await this.collection.doc(id).get()).data() as Doc | undefined }
  async write(id: string, doc: Doc) { await this.collection.doc(id).set(doc) }
  async erase(id: string) { await this.collection.doc(id).delete() }
}

export type ShadowRecord = { flag: FlagName; userId?: string; ok: boolean; result?: unknown; error?: string; ms: number }

export class Flags {
  private env: Overrides
  private kill: Set<FlagName>
  private cache = new Map<string, { at: number; doc?: Doc }>()
  private backend: FlagBackend
  private now: () => number
  private onShadow: (r: ShadowRecord) => void
  constructor(backend: FlagBackend, env: Record<string, string | undefined>, now = () => Date.now(),
    onShadow: (r: ShadowRecord) => void = r => console.log(JSON.stringify({ event: 'flag.shadow', ...r })), warn = (m: string) => console.warn(m)) {
    this.backend = backend
    this.now = now
    this.onShadow = onShadow
    this.env = parseFlagEnv(env.NEXO_FLAGS, warn)
    this.kill = parseKill(env.NEXO_FLAGS_KILL)
  }

  private async doc(id: string) {
    const hit = this.cache.get(id)
    if (hit && this.now() - hit.at < FLAG_TTL_MS) return hit.doc
    let doc: Doc | undefined
    // Si Firestore falla, se usa lo último conocido; sin nada conocido, se cae al entorno. Nunca se enciende por error.
    try { doc = await this.backend.read(id) } catch { return hit?.doc }
    this.cache.set(id, { at: this.now(), doc })
    return doc
  }

  async state(name: FlagName, userId?: string): Promise<FlagState> {
    const meta = { name, pr: FLAGS[name].pr, about: FLAGS[name].about }
    const fix = (mode: FlagMode): FlagMode => mode === 'shadow' && !FLAGS[name].shadow ? 'off' : mode
    if (this.kill.has(name)) return { ...meta, mode: 'off', source: 'kill' }
    const user = userId ? (await this.doc(userId))?.modes[name] : undefined
    if (user) return { ...meta, mode: fix(user), source: 'user' }
    const global = (await this.doc(GLOBAL))?.modes[name]
    if (global) return { ...meta, mode: fix(global), source: 'global' }
    if (this.env[name]) return { ...meta, mode: fix(this.env[name]!), source: 'env' }
    return { ...meta, mode: 'off', source: 'default' }
  }
  async mode(name: FlagName, userId?: string) { return (await this.state(name, userId)).mode }
  async isOn(name: FlagName, userId?: string) { return (await this.mode(name, userId)) === 'on' }
  async all(userId?: string) { return Promise.all(FLAG_NAMES.map(name => this.state(name, userId))) }

  /** Cambia una bandera. `mode: null` quita el valor de ese ámbito. Invalida la caché al momento. */
  async set(name: FlagName, mode: FlagMode | null, scope: { userId: string } | 'global') {
    const id = scope === 'global' ? GLOBAL : scope.userId
    const current = await this.backend.read(id)
    const modes: Overrides = { ...current?.modes }
    if (mode) modes[name] = mode; else delete modes[name]
    await this.backend.write(id, { ...current, userId: id, modes, updatedAt: this.now() })
    this.cache.delete(id)
  }

  /** P26: prueba de papeles vigente del usuario (o nada si caducó). */
  async rolesTrial(userId: string) {
    const trial = (await this.doc(userId))?.roles
    return trial && trial.until > this.now() ? trial : undefined
  }
  async setRolesTrial(userId: string, trial: { arm: string; overrides: RoleOverrides; ttlMs: number } | null) {
    const current = await this.backend.read(userId)
    const { roles: _old, ...rest } = current ?? { userId, modes: {}, updatedAt: this.now() }
    const roles = trial ? { arm: trial.arm, overrides: trial.overrides, until: this.now() + Math.min(trial.ttlMs, ROLES_TRIAL_MAX_MS) } : undefined
    await this.backend.write(userId, { ...rest, userId, updatedAt: this.now(), ...(roles ? { roles } : {}) })
    this.cache.delete(userId)
  }
  async exportRolesTrial(userId: string) { return (await this.backend.read(userId))?.roles }

  async eraseUser(userId: string) { await this.backend.erase(userId); this.cache.delete(userId) }
  async exportUser(userId: string) { return (await this.backend.read(userId))?.modes ?? {} }

  /**
   * Ejecuta `live` si la bandera está encendida. En sombra ejecuta `shadow` aparte, registra su resultado
   * y devuelve lo de `fallback`: el usuario no nota nada y un fallo de la sombra nunca rompe la misión.
   */
  async gate<T, S = unknown>(name: FlagName, userId: string | undefined, run: {
    live: () => Promise<T>; fallback: () => Promise<T>; shadow?: () => Promise<S>
  }): Promise<T> {
    const mode = await this.mode(name, userId)
    if (mode === 'on') return run.live()
    if (mode === 'shadow' && run.shadow) {
      const started = this.now()
      void run.shadow().then(
        result => this.onShadow({ flag: name, userId, ok: true, result, ms: this.now() - started }),
        error => this.onShadow({ flag: name, userId, ok: false, error: error instanceof Error ? error.message : String(error), ms: this.now() - started }))
    }
    return run.fallback()
  }
}

export function createFlags(config: Config, onShadow?: (r: ShadowRecord) => void) {
  const backend = config.memoryMode ? new MemoryFlagBackend()
    : new FirestoreFlagBackend(new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('userFlags', config.env)))
  return new Flags(backend, config.env as Record<string, string | undefined>, undefined, onShadow)
}
