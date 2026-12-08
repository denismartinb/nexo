// P19 · Herramienta `pagespeed`: medición real de rendimiento web por el broker (bandera `measure.pagespeed`).
import { pagespeedInput, type PageSpeedResult } from '../pagespeed.ts'
import { define, json } from './types.ts'

const LABELS = { lcp: ['LCP', 'ms'], cls: ['CLS', ''], ttfb: ['TTFB', 'ms'], fcp: ['FCP', 'ms'], tbt: ['TBT', 'ms'], si: ['Speed Index', 'ms'], performance: ['Rendimiento', 'puntos'] } as const
const NAMES = { mobile: 'móvil', desktop: 'escritorio' } as const

/** Mediciones con nombre y unidad estables, listas para `routine_record` (laboratorio y campo por separado). */
export function measurementsFor(result: Extract<PageSpeedResult, { ok: true }>) {
  const rows: { name: string; value: number; unit?: string }[] = []
  for (const strategy of ['mobile', 'desktop'] as const) {
    const r = result[strategy]
    if (!r) continue
    for (const [key, [label, unit]] of Object.entries(LABELS) as [keyof typeof LABELS, readonly [string, string]][]) {
      const value = r.lab[key]
      if (value !== undefined) rows.push({ name: `${label} ${NAMES[strategy]} (laboratorio)`, value, ...(unit ? { unit } : {}) })
    }
    for (const [key, metric] of Object.entries(r.field?.metrics ?? {})) {
      const [label, unit] = key === 'inp' ? ['INP', 'ms'] : LABELS[key as keyof typeof LABELS]
      rows.push({ name: `${label} ${NAMES[strategy]} (usuarios reales)`, value: metric.p75, ...(unit ? { unit } : {}) })
    }
  }
  return rows.slice(0, 20)
}

export const pagespeed = define(pagespeedInput.shape,
  'Mide el rendimiento real de una web pública con PageSpeed Insights: tres pasadas de laboratorio por estrategia (móvil y escritorio) ' +
  'con la mediana de cada métrica (LCP, CLS, TBT, FCP, TTFB, Speed Index y puntuación) y su valoración (bueno, mejorable, malo), y ' +
  'aparte los datos de usuarios reales de Chrome (p75 de 28 días: LCP, CLS, INP, TTFB) si la web tiene tráfico suficiente. INP solo existe ' +
  'en datos de usuarios reales; en laboratorio, TBT es la aproximación: dilo así, no inventes un INP. Tarda entre 30 y 90 s. Si la web está ' +
  'caída, pide acceso o no carga, lo dice: infórmalo tal cual, no como lentitud. En una rutina, pasa `medidas` a routine_record sin cambiar los nombres.',
  ({ url }) => 'Midiendo el rendimiento de ' + new URL(url).hostname,
  async ({ pagespeed: measure, signal }, input) => {
    if (!measure) return { error: true, text: 'La medición de rendimiento no está disponible.' }
    const result = await measure(input, signal)
    if (!result.ok) return { ...json({ ...result, aviso: 'No se pudo medir. No inventes valores: explica el motivo.' }), error: true }
    const field = [result.mobile?.field, result.desktop?.field]
    return json({ ...result, medidas: measurementsFor(result),
      notas: [
        'Laboratorio: mediana de ' + (result.mobile?.runs ?? result.desktop?.runs) + ' pasadas; `spread` es el mínimo y máximo de hoy (ruido).',
        field.some(Boolean) ? (field.some(f => f?.scope === 'origin') ? 'Usuarios reales: datos del sitio entero (no hay suficientes de esta URL).' : 'Usuarios reales: datos de esta URL.')
          : 'Sin datos de usuarios reales (poco tráfico): no hay INP medido; usa TBT de laboratorio como aproximación y dilo.',
      ] })
  })
