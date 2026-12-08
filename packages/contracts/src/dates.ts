/**
 * P10 · Regla única de fechas, en la zona del usuario (Europe/Madrid por defecto).
 * - «del 12 al 16» sin mes = la próxima vez que ocurre el día 12 (hoy cuenta); si el 16 es menor que el 12, cruza al mes
 *   siguiente. Con mes («del 12 al 16 de enero») y sin año = la próxima vez que ocurre esa fecha.
 * - «hoy», «mañana», «pasado mañana» según el día de Madrid, no el de UTC (a las 23:59 o a las 00:30 importa).
 * - «este finde» = el sábado y el domingo de esta semana (si hoy es domingo, solo hoy); «el próximo finde», el siguiente.
 * Cada resolución trae la frase que el agente debe decir en la respuesta. Las expresiones regulares aquí solo leen
 * fechas: no deciden el destino de ningún encargo.
 */
export type CalendarDay = { year: number; month: number; day: number }
export type DateResolution = { phrase: string; start: string; end?: string; nights?: number; rule: string; say: string }

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const monthPattern = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre'

const serial = ({ year, month, day }: CalendarDay) => Date.UTC(year, month - 1, day) / 86_400_000
const fromSerial = (n: number): CalendarDay => { const d = new Date(n * 86_400_000); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() } }
const exists = (year: number, month: number, day: number) => day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
const addMonths = (year: number, month: number, n: number) => ({ year: year + Math.floor((month - 1 + n) / 12), month: ((month - 1 + n) % 12 + 12) % 12 + 1 })
export const iso = (d: CalendarDay) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
const weekday = (d: CalendarDay) => new Date(serial(d) * 86_400_000).getUTCDay()
const monthOf = (name: string) => name === 'setiembre' ? 9 : MONTHS.indexOf(name) + 1

/** El día de calendario de `now` en la zona del usuario. */
export function zonedDay(now: Date, timeZone = 'Europe/Madrid'): CalendarDay {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now).map(p => [p.type, p.value]))
  return { year: +parts.year, month: +parts.month, day: +parts.day }
}

export function longDay(d: CalendarDay, withYear = true, withWeekday = false) {
  return (withWeekday ? WEEKDAYS[weekday(d)] + ' ' : '') + `${d.day} de ${MONTHS[d.month - 1]}` + (withYear ? ` de ${d.year}` : '')
}

/** «Hoy es lunes, 7 de diciembre de 2026 (hora de Madrid).» */
export function todayLine(now: Date, timeZone = 'Europe/Madrid') {
  const d = zonedDay(now, timeZone)
  return `Hoy es ${WEEKDAYS[weekday(d)]}, ${longDay(d)} (hora de ${timeZone === 'Europe/Madrid' ? 'Madrid' : timeZone}).`
}

/** P05: fecha, hora y zona del momento del turno, para que el agente no la suponga. */
export function clockLine(now: Date, timeZone = 'Europe/Madrid') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' })
    .formatToParts(now).map(part => [part.type, part.value]))
  const offset = parts.timeZoneName === 'GMT' ? 'UTC+00:00' : String(parts.timeZoneName).replace('GMT', 'UTC')
  return todayLine(now, timeZone).replace(/ \(hora de [^)]*\)\.$/, '') + `, ${parts.hour}:${parts.minute} en ${timeZone === 'Europe/Madrid' ? 'Madrid' : timeZone} (${timeZone}, ${offset}).`
}

/** Próxima vez que ocurre el día `day` desde `today` (hoy cuenta); salta meses que no tienen ese día. */
export function nextDay(day: number, today: CalendarDay): CalendarDay {
  for (let n = 0; n < 24; n++) {
    const { year, month } = addMonths(today.year, today.month, n)
    if (exists(year, month, day) && serial({ year, month, day }) >= serial(today)) return { year, month, day }
  }
  throw new Error('Día no válido.')
}

/** Próxima vez que ocurre `day` de `month` (hoy cuenta) si no se da el año. */
function nextDate(day: number, month: number, today: CalendarDay, year?: number): CalendarDay | undefined {
  if (year) return exists(year, month, day) ? { year, month, day } : undefined
  for (let y = today.year; y <= today.year + 4; y++) if (exists(y, month, day) && serial({ year: y, month, day }) >= serial(today)) return { year: y, month, day }
}

function range(phrase: string, start: CalendarDay, end: CalendarDay, rule: string): DateResolution {
  const nights = serial(end) - serial(start)
  const sameYear = start.year === end.year
  const text = start.month === end.month && sameYear ? `del ${start.day} al ${longDay(end)}`
    : `del ${longDay(start, !sameYear)} al ${longDay(end)}`
  return { phrase, start: iso(start), end: iso(end), nights, rule, say: `${text} (${nights} ${nights === 1 ? 'noche' : 'noches'})` }
}

export function resolveDates(text: string, now: Date, timeZone = 'Europe/Madrid'): DateResolution[] {
  const today = zonedDay(now, timeZone)
  const lower = text.toLowerCase()
  const found: DateResolution[] = []
  const taken: [number, number][] = []
  const free = (i: number, j: number) => taken.every(([a, b]) => j <= a || i >= b)
  const add = (match: RegExpMatchArray, item: DateResolution | undefined) => {
    const i = match.index!, j = i + match[0].length
    if (!item || !free(i, j)) return
    taken.push([i, j]); found.push(item)
  }
  // Intervalos: «del 12 al 16», «del 30 de diciembre al 2 de enero», «entre el 12 y el 16 de marzo de 2027».
  const between = new RegExp(`\\b(?:del|desde el|entre el)\\s+(\\d{1,2})(?:\\s+de\\s+(${monthPattern}))?(?:\\s+de\\s+(\\d{4}))?\\s+(?:al|hasta el|y el)\\s+(\\d{1,2})(?:\\s+de\\s+(${monthPattern}))?(?:\\s+de\\s+(\\d{4}))?`, 'g')
  for (const m of lower.matchAll(between)) {
    const [phrase, d1s, m1, y1, d2s, m2, y2] = m
    const d1 = +d1s, d2 = +d2s
    let start: CalendarDay | undefined, end: CalendarDay | undefined, rule: string
    if (!m1 && !m2) {
      rule = 'sin mes: la próxima vez que ocurre el día de entrada'
      // Si el día final no existe en ese mes (p. ej. «del 28 al 30» en febrero), se busca el siguiente mes en que existan los dos.
      let cursor = today
      for (let n = 0; n < 24 && !end; n++) {
        try { start = nextDay(d1, cursor) } catch { break }
        const next = d2 > d1 ? { year: start.year, month: start.month } : addMonths(start.year, start.month, 1)
        if (exists(next.year, next.month, d2)) end = { ...next, day: d2 }
        else { const after = addMonths(start.year, start.month, 1); cursor = { ...after, day: 1 } }
      }
    } else if (m2 && !m1) {
      // El mes final vale para los dos días, salvo que la entrada sea mayor (cruza de mes hacia atrás).
      rule = 'mes al final: vale para los dos días'
      const month = monthOf(m2)
      const pair = (last: CalendarDay | undefined): [CalendarDay | undefined, CalendarDay | undefined] => {
        if (!last) return [undefined, undefined]
        const from = d1 > d2 ? addMonths(last.year, last.month, -1) : { year: last.year, month: last.month }
        return [exists(from.year, from.month, d1) ? { ...from, day: d1 } : undefined, last]
      }
      ;[start, end] = pair(nextDate(d2, month, today, y2 ? +y2 : undefined))
      if (start && end && !y2 && serial(start) < serial(today)) [start, end] = pair(nextDate(d2, month, { year: end.year + 1, month: 1, day: 1 }))
    } else {
      rule = 'fechas con mes'
      start = nextDate(d1, monthOf(m1!), today, y1 ? +y1 : undefined)
      if (start) {
        const month = m2 ? monthOf(m2) : d2 > d1 ? start.month : addMonths(start.year, start.month, 1).month
        end = nextDate(d2, month, start, y2 ? +y2 : undefined)
      }
    }
    if (start && end && serial(end) > serial(start)) add(m, range(phrase, start, end, rule))
  }
  // Fechas sueltas: «el 12 de diciembre», «3 de enero de 2027».
  for (const m of lower.matchAll(new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${monthPattern})(?:\\s+de\\s+(\\d{4}))?`, 'g'))) {
    const date = nextDate(+m[1], monthOf(m[2]), today, m[3] ? +m[3] : undefined)
    if (date) add(m, { phrase: m[0], start: iso(date), rule: 'fecha con mes: la próxima vez que ocurre', say: 'el ' + longDay(date, true, true) })
  }
  const relative: [RegExp, number, string][] = [[/\bpasado mañana\b/g, 2, 'pasado mañana'], [/(?<!(?:la|por la|de la|esta)\s)\bmañana\b/g, 1, 'mañana'], [/\bhoy\b/g, 0, 'hoy']]
  for (const [pattern, offset, name] of relative) for (const m of lower.matchAll(pattern)) {
    const date = fromSerial(serial(today) + offset)
    add(m, { phrase: m[0], start: iso(date), rule: `${name} en hora de Madrid`, say: `${name}, ${longDay(date, true, true)}` })
  }
  for (const m of lower.matchAll(/\b(este|el próximo|el proximo|el siguiente)\s+(?:finde|fin de semana)\b/g)) {
    const wd = weekday(today)
    let saturday = serial(today) + ((6 - wd + 7) % 7)
    if (wd === 0) saturday = serial(today) - 1
    if (m[1] !== 'este' && (wd === 6 || wd === 0)) saturday += 7
    const start = wd === 0 && m[1] === 'este' ? today : fromSerial(saturday)
    const end = fromSerial(saturday + 1)
    add(m, serial(start) === serial(end)
      ? { phrase: m[0], start: iso(start), rule: 'este finde un domingo: hoy', say: 'hoy, ' + longDay(start, true, true) }
      : { ...range(m[0], start, end, 'fin de semana: sábado y domingo'), say: `el sábado ${start.day} y el domingo ${longDay(end)}` })
  }
  return found
}
