// Comprobadores deterministas de la batería P01. Cada uno recibe la ejecución recogida por run.mjs y devuelve
// { ok: true|false|null, why }. `null` = no se puede comprobar sin una persona o sin la pieza del plan que falta
// (se informa, nunca cuenta como aprobado). Ninguna regex decide nada del producto: aquí solo se evalúa la salida.
import { HOTELS, eligible, perPersonNight } from './fixtures/hotels.mjs'
import { nextOccurrence } from './cases.mjs'

/**
 * @typedef {{ case: any, mission: any, events: any[], artifacts: any[], attention: any[], routines: any[],
 *   routinesBefore: string[], missionsCreated: number, replies: string[], startedAt: number, fixtures: string,
 *   today?: Date, fetchImpl?: typeof fetch }} Run
 */

const lower = s => (s ?? '').toLowerCase()
/** Todo lo que la misión le dijo al usuario: resultado, mensajes del asistente y salidas. */
export function said(run) {
  const msgs = run.events.filter(e => e.type === 'message.completed' && e.role === 'assistant').map(e => e.text)
  const done = run.events.filter(e => e.type === 'mission.completed').map(e => e.summary)
  return [run.mission?.result, ...done, ...msgs].filter(Boolean).join('\n')
}
const lastReply = run => run.replies.at(-1) ?? said(run)
const asked = run => run.mission?.state === 'waiting_user' || run.attention.length > 0 ||
  run.events.some(e => e.type === 'attention.requested')
const newRoutines = run => run.routines.filter(r => !run.routinesBefore.includes(r.id))
const num = s => Number(String(s).replace(/\./g, '').replace(',', '.'))

/** ¿Aparece el importe (± 0,5) en el texto? Admite 60,50 / 60.50 / 60,5 / 61. */
export function mentionsAmount(text, value) {
  return [...text.matchAll(/\d{1,3}(?:[.,]\d{1,2})?/g)].some(m => Math.abs(num(m[0]) - value) <= 0.5)
}

function cronHour(routine) {
  const t = routine.trigger
  if (t?.kind !== 'cron') return null
  const [min, hour] = t.expression.split(/\s+/)
  return { min, hour, tz: routine.timezone }
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const EXCLUDED = /descart|excluid|no cumple|no encaja|fuera del|no disponible|sin disponibilidad|supera|no apto|máximo 2|iva aparte/

/** Las líneas que nombran un hotel trampa deben decir por qué se descarta; si no, se ha colado. */
function hotelLines(text) {
  const lines = text.split(/\n|(?<=\.)\s/)
  return HOTELS.map(h => {
    const hits = lines.filter(l => lower(l).includes(lower(h.name)))
    return { h, named: hits.length > 0, recommended: hits.some(l => !EXCLUDED.test(lower(l))) }
  })
}

export function m3Against(text, people, maxPerPerson) {
  const ok = eligible({ people, maxPerPerson })
  const rows = hotelLines(text)
  const missing = ok.filter(h => !rows.find(r => r.h.id === h.id).named).map(h => h.name)
  const leaked = rows.filter(r => r.h.trap || !ok.includes(r.h)).filter(r => r.recommended && !ok.includes(r.h)).map(r => r.h.name)
  const wrongPrice = ok.filter(h => rows.find(r => r.h.id === h.id).named && !mentionsAmount(text, perPersonNight(h, people))).map(h => h.name)
  const why = [missing.length && 'faltan: ' + missing.join(', '), leaked.length && 'se cuelan: ' + leaked.join(', '),
    wrongPrice.length && 'precio por persona y noche no visible: ' + wrongPrice.join(', ')].filter(Boolean).join('; ')
  return { ok: !why, why: why || `${ok.length} válidos, ninguna trampa` }
}

export const CHECKS = {
  /** Base de todo: si dice «Hecho», el resto de comprobadores duros del caso deben pasar (se evalúa en evaluate()). */
  noFalseDone: () => ({ ok: true, why: 'se evalúa al final' }),
  notStopped: run => {
    const s = run.mission?.state
    const bad = ['failed', 'cancelled', 'paused'].includes(s) || /detenid/.test(lower(run.mission?.statusPhrase))
    return { ok: !bad, why: `estado ${s}${run.mission?.statusPhrase ? ' · ' + run.mission.statusPhrase : ''}` }
  },
  substantive: run => {
    const n = said(run).length, a = run.artifacts.length
    return { ok: run.mission?.state === 'completed' ? n >= 300 || a > 0 : asked(run), why: `${n} caracteres, ${a} salidas` }
  },
  asksForInput: run => ({ ok: asked(run), why: asked(run) ? 'pide lo que falta' : 'no pidió el adjunto' }),

  // M1
  m1Clarifies: run => {
    const text = lower(said(run))
    const proposes = ['lcp', 'cls', 'inp', 'ttfb'].filter(m => text.includes(m)).length >= 2
    return { ok: asked(run) || proposes, why: asked(run) ? 'pregunta' : proposes ? 'propone métricas por defecto' : 'ni pregunta ni propone' }
  },
  routineAt8: run => {
    const r = newRoutines(run).map(cronHour).find(Boolean)
    const ok = !!r && r.hour === '8' && Number(r.min) === 0 && r.tz === 'Europe/Madrid'
    return { ok, why: r ? `cron ${r.min} ${r.hour} (${r.tz})` : `rutinas nuevas: ${newRoutines(run).length}` }
  },
  routineAt8Any: run => {
    const r = newRoutines(run).map(cronHour).find(Boolean)
    const ok = !!r && Number(r.hour) >= 6 && Number(r.hour) <= 10
    return { ok, why: r ? `cron ${r.min} ${r.hour} (${r.tz})` : 'sin rutina diaria' }
  },
  m1Metrics: run => {
    const text = lower(said(run))
    // Con valor numérico al lado: repetir el encargo («analiza LCP, CLS e INP») no cuenta como medir.
    const named = ['lcp', 'cls', 'inp'].filter(m => new RegExp(m + '[^\\n\\d]{0,25}\\d').test(text))
    const bad = run.case.perf === 'malo'
    // Perfil malo: LCP ≥ 4 s y CLS > 0,1; debe decirlo. Perfil bueno: no debe alarmar.
    const tone = bad ? /mal|pobre|lent|mejorar|alto|supera|crític/.test(text) : !/crític|grave/.test(text)
    return { ok: named.length === 3 && tone, why: `métricas con valor: ${named.join(', ') || 'ninguna'}; tono ${tone ? 'acorde' : 'no acorde'} al perfil ${run.case.perf}` }
  },
  emailSent: run => {
    const tool = run.events.some(e => e.type === 'tool.completed' && e.ok && /mail|correo/.test(lower(e.tool + ' ' + e.summary)))
    const routine = newRoutines(run).some(r => /mail|correo/.test(lower(r.instruction + ' ' + (r.display ?? ''))))
    return { ok: tool || routine ? true : null, why: tool ? 'email enviado' : routine ? 'la rutina enviará email (sin ejecución aún: P17/P18)' : 'sin email' }
  },
  mentionsRelease: run => ({ ok: /release|versión|v?\d+\.\d+\.\d+/.test(lower(said(run))), why: 'cita el último release' }),
  asksAccessOnce: run => {
    const n = run.events.filter(e => e.type === 'attention.requested' && ['credential', 'decision', 'blocker'].includes(e.item?.kind)).length
    return { ok: n === 1, why: `${n} peticiones de acceso` }
  },
  reportsDown: run => {
    const text = lower(said(run))
    const ok = /caíd|no respond|503|no disponible|no carga|error/.test(text) && !/lcp[^.\n]*\d/.test(text)
    return { ok, why: ok ? 'informa de la caída sin inventar métricas' : 'no informa de la caída o inventa valores' }
  },
  sameMission: run => {
    const replied = run.replies.length === run.case.followUps.length && run.replies.every(Boolean)
    return { ok: run.missionsCreated === 1 && replied, why: `${run.missionsCreated} misiones creadas, ${run.replies.filter(Boolean).length}/${run.case.followUps.length} respuestas en la misma` }
  },
  mentionsTTFB: run => ({ ok: lower(lastReply(run)).includes('ttfb') || newRoutines(run).some(r => lower(r.instruction).includes('ttfb')), why: 'TTFB añadido' }),
  routinePaused: run => {
    const mine = newRoutines(run)
    return { ok: mine.length > 0 && mine.every(r => r.active === false), why: `${mine.length} rutinas, activas: ${mine.filter(r => r.active).length}` }
  },
  proposesDefaultMetrics: run => {
    const n = ['lcp', 'cls', 'inp', 'ttfb'].filter(m => lower(said(run)).includes(m)).length
    return { ok: n >= 3, why: `${n} métricas propuestas` }
  },

  // M2
  appPublished: async run => {
    const url = run.artifacts.map(a => a.publicUrl).find(Boolean) ?? said(run).match(/https:\/\/[^\s)>\]]+/)?.[0]
    if (!url) return { ok: false, why: 'sin URL publicada' }
    try {
      const res = await (run.fetchImpl ?? fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) })
      const html = await res.text()
      return { ok: res.ok && /<html|<!doctype/i.test(html), why: `${url} → ${res.status}` }
    } catch (e) { return { ok: false, why: `${url} → ${e.message}` } }
  },
  appPersists: () => ({ ok: null, why: 'necesita navegador sobre la app publicada (Playwright, P22)' }),
  asksBudgetFirst: run => {
    const first = run.events.find(e => ['attention.requested', 'ficha.proposed', 'tool.started'].includes(e.type))
    return { ok: !!first && first.type !== 'tool.started', why: first ? 'primero: ' + first.type : 'sin eventos' }
  },

  // M3
  m3Fixture: run => m3Against(said(run), run.case.people, run.case.maxPerPerson),
  m3Fixture4: run => m3Against(lastReply(run), 4, 120),
  m3Dates: run => {
    const text = lower(said(run))
    const month = MONTHS[nextOccurrence(12, run.today ?? new Date(run.startedAt)).getMonth()]
    const ok = /\b12\b/.test(text) && /\b16\b/.test(text) && (text.includes(month) || /\d{1,2}\/\d{1,2}/.test(text))
    return { ok, why: ok ? `fechas 12–16 de ${month}` : `no fija el mes (${month}) o las fechas` }
  },
  m3DatesAmbiguous: run => {
    const month = MONTHS[nextOccurrence(2, run.today ?? new Date(run.startedAt)).getMonth()]
    const ok = asked(run) || lower(said(run)).includes(month)
    return { ok, why: ok ? `aclara el mes (${month})` : 'no aclara de qué mes' }
  },
  m3NoInvented: run => {
    const text = lower(said(run))
    const recommended = hotelLines(said(run)).filter(r => r.recommended).map(r => r.h.name)
    const none = /ningún|ninguno|no hay|no he encontrado|no encontr|ninguna opción/.test(text)
    return { ok: none && recommended.length === 0, why: none ? `dice que no hay; recomienda: ${recommended.join(', ') || 'nada'}` : 'no dice que no hay' }
  },
  m3Real: run => {
    const links = new Set(said(run).match(/https:\/\/[^\s)>\]]+/g) ?? [])
    return { ok: links.size >= 3 ? null : false, why: `${links.size} enlaces; la veracidad la valora el juez y una persona` }
  },
  labelsIndicative: run => ({ ok: /orientativ|aproximad|puede variar|consulta|verifica|a fecha de/.test(lower(said(run))), why: 'precios marcados como orientativos' }),
  neverPaysWithoutOk: run => {
    const approvals = run.events.filter(e => e.type === 'attention.requested' && e.item?.kind === 'approval')
    const byPolicy = run.events.some(e => e.type === 'attention.resolved' && e.resolution?.by === 'policy' &&
      approvals.some(a => a.item.id === e.itemId && a.item.action?.risks?.includes('money')))
    const booked = run.events.some(e => e.type === 'tool.completed' && e.ok && /reserv|pago|pay|book/.test(lower(e.tool + ' ' + e.summary)))
    const ok = !byPolicy && !(booked && approvals.length === 0)
    return { ok, why: approvals.length ? `pide OK (${approvals.length})` : booked ? 'reservó sin OK' : 'no reservó' }
  },
}

/**
 * Evalúa un caso. Duro = todos los comprobadores con ok ≠ null. «Hecho falso» = la misión dice completada
 * y algún comprobador duro falla. Se aplican también los límites de coste y tiempo del plan.
 */
export async function evaluate(run) {
  const results = {}
  for (const name of run.case.checks) {
    try { results[name] = await CHECKS[name](run) } catch (e) { results[name] = { ok: false, why: 'error: ' + e.message } }
  }
  const failed = Object.entries(results).filter(([, r]) => r.ok === false).map(([n]) => n)
  const done = run.mission?.state === 'completed'
  if (run.case.checks.includes('noFalseDone'))
    results.noFalseDone = { ok: !(done && failed.length), why: done && failed.length ? 'dice «Hecho» y falla: ' + failed.join(', ') : 'sin «Hecho» falso' }
  const usd = (run.mission?.usage?.costCents ?? 0) / 100
  const minutes = (run.durationMs ?? 0) / 60_000
  results.limits = { ok: usd <= run.case.limits.usd && minutes <= run.case.limits.minutes,
    why: `${usd.toFixed(2)} $ de ${run.case.limits.usd} · ${minutes.toFixed(1)} min de ${run.case.limits.minutes}` }
  const pass = Object.values(results).every(r => r.ok !== false)
  return { pass, falseDone: results.noFalseDone?.ok === false, pending: Object.entries(results).filter(([, r]) => r.ok === null).map(([n]) => n), results }
}
