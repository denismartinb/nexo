// P19 · Medición real con PageSpeed Insights (API v5), desde el broker (el sandbox del agente no tiene internet).
// Tres pasadas de laboratorio por estrategia (móvil y escritorio) y mediana de cada métrica; los datos de campo (CrUX)
// van aparte y nunca se mezclan con los de laboratorio. Cuota por minuto o error pasajero ⇒ reintento con espera;
// cuota diaria agotada ⇒ error claro sin reintentar. Una web caída o con acceso no se presenta como «lenta».
import { z } from 'zod'
import { median, rate, type MetricKey, type Rating } from '../../packages/contracts/src/metrics.ts'

export const STRATEGIES = ['mobile', 'desktop'] as const
export type Strategy = typeof STRATEGIES[number]
export const pagespeedInput = z.strictObject({
  // PageSpeed la abre desde Google, no desde nuestra red; aun así, solo webs públicas por http(s) y sin credenciales en la URL.
  url: z.url().max(2_048).refine(value => { const u = new URL(value)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && u.hostname.includes('.') &&
      !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) }, 'Usa la URL pública de la web.'),
  strategies: z.array(z.enum(STRATEGIES)).min(1).max(2).optional(),
})

type LabKey = Exclude<MetricKey, 'inp'>
type FieldKey = 'lcp' | 'cls' | 'inp' | 'ttfb' | 'fcp'
export type LabRun = Partial<Record<LabKey, number>>
export type FieldData = { scope: 'url' | 'origin'; metrics: Partial<Record<FieldKey, { p75: number; rating: Rating }>> }
export type StrategyResult = {
  runs: number
  /** Mediana de las pasadas que terminaron, en ms (CLS sin unidad, rendimiento 0–100). */
  lab: LabRun
  ratings: Partial<Record<LabKey, Rating>>
  /** Mínimo y máximo de las pasadas: el ruido de hoy. */
  spread: Partial<Record<LabKey, [number, number]>>
  /** Datos reales de usuarios de Chrome (p75 de 28 días), o null si la web no tiene tráfico suficiente. */
  field: FieldData | null
}
export type PageSpeedResult =
  | { ok: true; url: string; finalUrl: string; measuredAt: string; mobile?: StrategyResult; desktop?: StrategyResult; calls: number; retries: number }
  | { ok: false; url: string; problem: 'caida' | 'acceso' | 'inalcanzable' | 'cuota' | 'servicio'; status?: number; detail: string; calls: number; retries: number }

export type PsiResponse = { status: number; body: unknown }
export type PsiCall = (url: string, strategy: Strategy, signal: AbortSignal) => Promise<PsiResponse>

const LAB_AUDITS: Record<LabKey, string> = {
  lcp: 'largest-contentful-paint', cls: 'cumulative-layout-shift', ttfb: 'server-response-time', fcp: 'first-contentful-paint',
  tbt: 'total-blocking-time', si: 'speed-index', performance: '',
}
const FIELD_KEYS: Record<FieldKey, string> = {
  lcp: 'LARGEST_CONTENTFUL_PAINT_MS', cls: 'CUMULATIVE_LAYOUT_SHIFT_SCORE', inp: 'INTERACTION_TO_NEXT_PAINT',
  ttfb: 'EXPERIMENTAL_TIME_TO_FIRST_BYTE', fcp: 'FIRST_CONTENTFUL_PAINT_MS',
}
const round = (key: MetricKey, n: number) => key === 'cls' ? Math.round(n * 1_000) / 1_000 : Math.round(n)

type Lighthouse = { finalUrl?: string; finalDisplayedUrl?: string; runtimeError?: { code?: string; message?: string };
  categories?: { performance?: { score?: number | null } }; audits?: Record<string, { numericValue?: number }> }
type Experience = { id?: string; origin_fallback?: boolean; metrics?: Record<string, { percentile?: number }> }
type Psi = { lighthouseResult?: Lighthouse; loadingExperience?: Experience; originLoadingExperience?: Experience }

/** Una pasada de laboratorio tipada. Sin `lighthouseResult` legible ⇒ undefined. */
export function labRun(body: unknown): LabRun | undefined {
  const lh = (body as Psi)?.lighthouseResult
  if (!lh?.audits) return undefined
  const run: LabRun = {}
  for (const [key, audit] of Object.entries(LAB_AUDITS) as [LabKey, string][]) {
    const value = key === 'performance' ? (lh.categories?.performance?.score ?? NaN) * 100 : lh.audits[audit]?.numericValue
    if (typeof value === 'number' && Number.isFinite(value)) run[key] = round(key, value)
  }
  return run
}

/** Datos de campo de la URL, o del origen si PageSpeed no tiene de la URL (se dice cuál). CLS llega ×100. */
export function fieldData(body: unknown): FieldData | null {
  const psi = body as Psi
  const url = psi?.loadingExperience
  const source = url?.metrics && Object.keys(url.metrics).length ? url : psi?.originLoadingExperience
  if (!source?.metrics || !Object.keys(source.metrics).length) return null
  const metrics: FieldData['metrics'] = {}
  for (const [key, name] of Object.entries(FIELD_KEYS) as [FieldKey, string][]) {
    const p = source.metrics[name]?.percentile
    if (typeof p !== 'number' || !Number.isFinite(p)) continue
    const p75 = key === 'cls' ? p / 100 : p
    metrics[key] = { p75, rating: rate(key, p75) }
  }
  if (!Object.keys(metrics).length) return null
  return { scope: source === url && !url?.origin_fallback ? 'url' : 'origin', metrics }
}

export function summarize(runs: LabRun[], field: FieldData | null): StrategyResult {
  const lab: LabRun = {}, ratings: StrategyResult['ratings'] = {}, spread: StrategyResult['spread'] = {}
  for (const key of Object.keys(LAB_AUDITS) as LabKey[]) {
    const values = runs.map(r => r[key]).filter((v): v is number => v !== undefined)
    const m = median(values)
    if (m === undefined) continue
    lab[key] = round(key, m)
    ratings[key] = rate(key, lab[key]!)
    spread[key] = [Math.min(...values), Math.max(...values)]
  }
  return { runs: runs.length, lab, ratings, spread, field }
}

type Failure = { retry: boolean; result: Omit<Extract<PageSpeedResult, { ok: false }>, 'ok' | 'url' | 'calls' | 'retries'> }

/** Clasifica una respuesta fallida de PageSpeed o un error de Lighthouse dentro de una respuesta 200. */
export function failure(response: PsiResponse): Failure | undefined {
  const body = response.body as { error?: { message?: string; details?: { metadata?: { quota_unit?: string } }[] } } & Psi
  const runtime = response.status === 200 ? body?.lighthouseResult?.runtimeError : undefined
  if (response.status === 200 && (!runtime?.code || runtime.code === 'NO_ERROR')) return undefined
  const message = String((runtime ? `${runtime.code}: ${runtime.message ?? ''}` : body?.error?.message) ?? 'Sin detalle.').slice(0, 300)
  if (response.status === 429) {
    const daily = /per day|\/d\//i.test(message) || body?.error?.details?.some(d => /\/d\//.test(d.metadata?.quota_unit ?? ''))
    return daily ? { retry: false, result: { problem: 'cuota', status: 429, detail: 'Se agotó la cuota diaria de PageSpeed Insights.' } }
      : { retry: true, result: { problem: 'cuota', status: 429, detail: 'PageSpeed Insights limita las consultas por minuto.' } }
  }
  if (response.status >= 500) return { retry: true, result: { problem: 'servicio', status: response.status, detail: 'PageSpeed Insights no respondió bien.' } }
  // Lighthouse no pudo cargar la página: el estado HTTP de la web va en el mensaje («Status code: 503»).
  const code = Number(/status code:?\s*(\d{3})/i.exec(message)?.[1])
  if (code >= 500) return { retry: false, result: { problem: 'caida', status: code, detail: `La web respondió ${code}: está caída o fallando.` } }
  if (code === 401 || code === 403) return { retry: false, result: { problem: 'acceso', status: code, detail: `La web pide acceso (${code}); PageSpeed solo mide páginas públicas.` } }
  if (code >= 400) return { retry: false, result: { problem: 'inalcanzable', status: code, detail: `La web respondió ${code}.` } }
  if (/DNS|FAILED_DOCUMENT_REQUEST|ERRORED_DOCUMENT_REQUEST|NO_FCP|unable to reliably load/i.test(message))
    return { retry: false, result: { problem: 'inalcanzable', detail: 'PageSpeed no pudo cargar la página: ' + message } }
  return { retry: false, result: { problem: 'servicio', status: response.status, detail: message } }
}

export async function measurePageSpeed(url: string, call: PsiCall, options: {
  strategies?: readonly Strategy[]; runs?: number; signal?: AbortSignal; sleep?: (ms: number) => Promise<void>; now?: () => Date; backoff?: number[]
} = {}): Promise<PageSpeedResult> {
  const { strategies = STRATEGIES, runs = 3, signal = AbortSignal.timeout(170_000), backoff = [3_000, 10_000] } = options
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  let calls = 0, retries = 0, finalUrl = url, stop: Failure['result'] | undefined, last: Failure['result'] | undefined
  const one = async (strategy: Strategy) => {
    for (let attempt = 0; ; attempt++) {
      if (stop || signal.aborted) return undefined
      calls++
      const response = await call(url, strategy, signal).catch(() => ({ status: 503, body: {} }) as PsiResponse)
      const bad = failure(response)
      if (!bad) { finalUrl = (response.body as Psi).lighthouseResult?.finalDisplayedUrl ?? (response.body as Psi).lighthouseResult?.finalUrl ?? finalUrl; return response.body }
      // Lo que es de la página o de la cuota del día para todo; lo pasajero agotado solo pierde esta pasada.
      if (!bad.retry) { stop ??= bad.result; return undefined }
      if (attempt >= backoff.length) { last = bad.result; return undefined }
      retries++
      await sleep(backoff[attempt])
    }
  }
  const out: Partial<Record<Strategy, StrategyResult>> = {}
  for (const strategy of strategies) {
    // Las pasadas de una estrategia van en paralelo (cada una es un Lighthouse distinto en Google); las estrategias, en serie.
    const bodies = (await Promise.all(Array.from({ length: runs }, () => one(strategy)))).filter(b => b !== undefined)
    const lab = bodies.map(labRun).filter((r): r is LabRun => !!r)
    if (lab.length) out[strategy] = summarize(lab, fieldData(bodies[0]))
    if (stop && !lab.length) break
  }
  if (!out.mobile && !out.desktop) {
    const result = stop ?? last ?? { problem: 'servicio' as const, detail: signal.aborted ? 'La medición tardó demasiado.' : 'Sin resultados de PageSpeed.' }
    return { ok: false, url, ...result, calls, retries }
  }
  return { ok: true, url, finalUrl, measuredAt: (options.now?.() ?? new Date()).toISOString(), ...out, calls, retries }
}

/** Cliente real: clave de API si existe (`NEXO_PAGESPEED_KEY`); si no, la identidad del broker con la cuota del proyecto. */
export function psiClient(options: { key?: string; token?: () => Promise<string>; project?: string; fetch?: typeof fetch }): PsiCall {
  const doFetch = options.fetch ?? fetch
  return async (url, strategy, signal) => {
    const query = new URLSearchParams({ url, strategy: strategy.toUpperCase(), category: 'PERFORMANCE', locale: 'es' })
    if (options.key) query.set('key', options.key)
    const headers: Record<string, string> = { accept: 'application/json' }
    if (!options.key && options.token) {
      headers.authorization = 'Bearer ' + await options.token()
      if (options.project) headers['x-goog-user-project'] = options.project
    }
    const response = await doFetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + query, {
      headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) })
    return { status: response.status, body: await response.json().catch(() => ({})) }
  }
}
