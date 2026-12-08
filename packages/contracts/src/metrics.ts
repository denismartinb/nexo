// P19 · Métricas de rendimiento web: nombre canónico, unidad, umbrales y ruido.
// Puro y compartido: la herramienta `pagespeed` del Runner tipa con esto, el estado de rutina de la API compara con esto
// y la web lo usa para la valoración. Umbrales de Core Web Vitals (p75 de campo; en laboratorio, como referencia).

export const METRIC_KEYS = ['lcp', 'cls', 'inp', 'ttfb', 'fcp', 'tbt', 'si', 'performance'] as const
export type MetricKey = typeof METRIC_KEYS[number]
export type Rating = 'bueno' | 'mejorable' | 'malo'

type MetricSpec = {
  label: string
  /** Unidad canónica: ms, sin unidad (CLS) o puntos (0–100). */
  unit: 'ms' | '' | 'puntos'
  /** Hasta `good` es bueno; por encima de `poor`, malo (al revés si `higherIsBetter`). */
  good: number
  poor: number
  higherIsBetter?: true
  /** Ruido de una medición a otra: relativo y mínimo absoluto (en la unidad canónica). */
  noisePct: number
  noiseMin: number
}

export const METRICS: Record<MetricKey, MetricSpec> = {
  lcp: { label: 'LCP', unit: 'ms', good: 2_500, poor: 4_000, noisePct: 10, noiseMin: 150 },
  cls: { label: 'CLS', unit: '', good: 0.1, poor: 0.25, noisePct: 15, noiseMin: 0.02 },
  inp: { label: 'INP', unit: 'ms', good: 200, poor: 500, noisePct: 10, noiseMin: 25 },
  ttfb: { label: 'TTFB', unit: 'ms', good: 800, poor: 1_800, noisePct: 20, noiseMin: 80 },
  fcp: { label: 'FCP', unit: 'ms', good: 1_800, poor: 3_000, noisePct: 10, noiseMin: 150 },
  tbt: { label: 'TBT', unit: 'ms', good: 200, poor: 600, noisePct: 25, noiseMin: 50 },
  si: { label: 'Speed Index', unit: 'ms', good: 3_400, poor: 5_800, noisePct: 10, noiseMin: 200 },
  performance: { label: 'Rendimiento', unit: 'puntos', good: 90, poor: 50, higherIsBetter: true, noisePct: 0, noiseMin: 5 },
}

/**
 * Pista del nombre canónico a partir del nombre libre de una medición («LCP móvil», «lcp_ms», «Largest Contentful Paint»).
 * Solo sirve para valorar y medir el ruido; nunca decide nada del encargo.
 */
export function metricKey(name: string): MetricKey | undefined {
  const n = name.toLowerCase()
  if (/\blcp\b|largest.contentful/.test(n)) return 'lcp'
  if (/\bcls\b|layout.shift/.test(n)) return 'cls'
  if (/\binp\b|interaction.to.next/.test(n)) return 'inp'
  if (/\bttfb\b|time.to.first.byte|server.response/.test(n)) return 'ttfb'
  if (/\bfcp\b|first.contentful/.test(n)) return 'fcp'
  if (/\btbt\b|total.blocking/.test(n)) return 'tbt'
  if (/speed.index|\bsi\b/.test(n)) return 'si'
  if (/rendimiento|performance|puntuaci[oó]n|score/.test(n)) return 'performance'
  return undefined
}

/** Valor en la unidad canónica. Acepta s y ms para tiempos; sin unidad conocida se supone la canónica. */
export function canonical(key: MetricKey, value: number, unit?: string) {
  const u = (unit ?? '').trim().toLowerCase()
  if (METRICS[key].unit === 'ms' && (u === 's' || u === 'seg' || u === 'segundos')) return value * 1_000
  return value
}

export function rate(key: MetricKey, value: number): Rating {
  const { good, poor, higherIsBetter } = METRICS[key]
  if (higherIsBetter) return value >= good ? 'bueno' : value < poor ? 'malo' : 'mejorable'
  return value <= good ? 'bueno' : value > poor ? 'malo' : 'mejorable'
}

/** Valoración de una medición con nombre libre, o nada si no es una métrica conocida. */
export function rateMeasurement(name: string, value: number, unit?: string): Rating | undefined {
  const key = metricKey(name)
  return key ? rate(key, canonical(key, value, unit)) : undefined
}

export function median(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (!sorted.length) return undefined
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Banda de ruido alrededor de una referencia (en la unidad de la medición): la mayor entre el ruido típico de la métrica
 * y dos desviaciones de la historia reciente (con al menos 4 puntos). Un cambio dentro de la banda no es un cambio.
 */
export function noiseBand(key: MetricKey, reference: number, history: number[] = [], unit?: string) {
  const spec = METRICS[key]
  const scale = canonical(key, 1, unit)
  const typical = Math.max(Math.abs(reference) * spec.noisePct / 100, spec.noiseMin / scale)
  if (history.length < 4) return typical
  const mean = history.reduce((s, v) => s + v, 0) / history.length
  const sd = Math.sqrt(history.reduce((s, v) => s + (v - mean) ** 2, 0) / (history.length - 1))
  return Math.max(typical, 2 * sd)
}

export type Change = { outsideNoise: boolean; worse: boolean; rating: Rating; previousRating: Rating; alert: boolean }

/**
 * ¿Ha cambiado de verdad? Solo hay alerta si el cambio sale del ruido, empeora y, además, la valoración baja o ya es mala.
 * Un empeoramiento dentro del ruido o que sigue en «bueno» no alerta.
 */
export function change(name: string, value: number, reference: number, history: number[] = [], unit?: string): Change | undefined {
  const key = metricKey(name)
  if (!key) return undefined
  const band = noiseBand(key, reference, history, unit)
  const outsideNoise = Math.abs(value - reference) > band
  const worse = METRICS[key].higherIsBetter ? value < reference : value > reference
  const rating = rate(key, canonical(key, value, unit)), previousRating = rate(key, canonical(key, reference, unit))
  const order: Rating[] = ['bueno', 'mejorable', 'malo']
  const alert = outsideNoise && worse && (order.indexOf(rating) > order.indexOf(previousRating) || rating === 'malo')
  return { outsideNoise, worse, rating, previousRating, alert }
}
