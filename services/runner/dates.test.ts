import assert from 'node:assert/strict'
import test from 'node:test'
import { clockLine, resolveDates, todayLine, zonedDay } from '../../packages/contracts/src/dates.ts'
import { fichaProposal, newFicha, setAssumption } from '../../packages/contracts/src/ficha.ts'
import { nextOccurrence } from '../../evals/v22/cases.mjs'
import { datesBlock, datesInstructions } from './dates-context.ts'
import { assumptionSet, fichaPropose } from './tools/ficha.ts'
import { decide } from './policy.ts'

// Mediodía en Madrid del día dado (UTC+1 en invierno).
const at = (date: string, time = '12:00') => new Date(`${date}T${time}:00+01:00`)
const one = (text: string, now: Date) => {
  const found = resolveDates(text, now)
  assert.equal(found.length, 1, `${text} → ${JSON.stringify(found)}`)
  return found[0]
}
const span = (text: string, now: Date) => { const r = one(text, now); return [r.start, r.end, r.nights] }

test('U-D1: «del 12 al 16» es la próxima vez que ocurre, y se dice con mes y año', () => {
  const r = one('Busca hoteles del 12 al 16 en el centro de Oviedo', at('2026-12-07'))
  assert.deepEqual([r.start, r.end, r.nights], ['2026-12-12', '2026-12-16', 4])
  assert.equal(r.say, 'del 12 al 16 de diciembre de 2026 (4 noches)')
  // El día 20 ya pasó el 12: mes siguiente (y aquí, año siguiente).
  assert.deepEqual(span('del 12 al 16', at('2026-12-20')), ['2027-01-12', '2027-01-16', 4])
  // Hoy cuenta.
  assert.deepEqual(span('del 12 al 16', at('2026-12-12')), ['2026-12-12', '2026-12-16', 4])
  // Misma regla que la batería (evals/v22/cases.mjs).
  for (const today of ['2026-01-31', '2026-02-15', '2026-06-30', '2026-12-07', '2026-12-28']) for (const day of [1, 2, 12, 16, 27]) {
    const expected = nextOccurrence(day, new Date(today + 'T12:00:00'))
    const got = one(`del ${day} al ${day + 1}`, at(today)).start
    assert.equal(got, `${expected.getFullYear()}-${String(expected.getMonth() + 1).padStart(2, '0')}-${String(expected.getDate()).padStart(2, '0')}`, `${today} día ${day}`)
  }
})

test('U-D1: cruces de mes y de año, meses explícitos y días que no existen', () => {
  const r = one('del 30 al 2', at('2026-12-07'))
  assert.deepEqual([r.start, r.end, r.nights], ['2026-12-30', '2027-01-02', 3])
  assert.equal(r.say, 'del 30 de diciembre de 2026 al 2 de enero de 2027 (3 noches)')
  assert.deepEqual(span('del 31 al 2', at('2026-11-05')), ['2026-12-31', '2027-01-02', 2])
  assert.deepEqual(span('del 28 de diciembre al 3 de enero', at('2026-12-07')), ['2026-12-28', '2027-01-03', 6])
  assert.deepEqual(span('del 30 al 2 de enero', at('2026-12-07')), ['2026-12-30', '2027-01-02', 3])
  assert.deepEqual(span('del 30 al 2 de enero', at('2027-01-05')), ['2027-12-30', '2028-01-02', 3])
  assert.deepEqual(span('del 12 al 16 de enero', at('2026-12-07')), ['2027-01-12', '2027-01-16', 4])
  assert.deepEqual(span('del 12 de diciembre al 3', at('2026-12-07')), ['2026-12-12', '2027-01-03', 22])
  assert.deepEqual(span('entre el 12 y el 16 de marzo de 2027', at('2026-12-07')), ['2027-03-12', '2027-03-16', 4])
  assert.deepEqual(span('desde el 1 hasta el 3 de febrero', at('2026-12-07')), ['2027-02-01', '2027-02-03', 2])
  const single = one('una cena el 12 de diciembre', at('2026-12-07'))
  assert.deepEqual([single.start, single.say], ['2026-12-12', 'el sábado 12 de diciembre de 2026'])
  assert.equal(one('el 3 de enero', at('2026-12-07')).start, '2027-01-03')
  assert.deepEqual(resolveDates('del 31 al 33', at('2026-12-07')), [])
  // «del 28 al 30» un 31 de enero: febrero no tiene 30, así que marzo.
  assert.deepEqual(span('del 28 al 30', at('2026-01-31')), ['2026-03-28', '2026-03-30', 2])
})

test('U-D1: «hoy» y «mañana» en hora de Madrid, también a las 23:59 y a las 00:30', () => {
  assert.equal(one('reserva para mañana', new Date('2026-12-31T22:59:00Z')).start, '2027-01-01')
  assert.equal(one('reserva para mañana', new Date('2026-12-31T22:59:00Z')).say, 'mañana, viernes 1 de enero de 2027')
  // 00:30 del 8 en Madrid es aún el 7 en UTC.
  assert.equal(one('¿qué hay hoy?', new Date('2026-12-07T23:30:00Z')).start, '2026-12-08')
  assert.deepEqual(zonedDay(new Date('2026-12-07T23:30:00Z')), { year: 2026, month: 12, day: 8 })
  assert.equal(one('pasado mañana', at('2026-12-07')).start, '2026-12-09')
  assert.deepEqual(resolveDates('llámame por la mañana o esta mañana', at('2026-12-07')), [])
  assert.equal(todayLine(at('2026-12-07')), 'Hoy es lunes, 7 de diciembre de 2026 (hora de Madrid).')
})

test('U-D1: «este finde» y «el próximo finde»', () => {
  const monday = one('algo para este finde', at('2026-12-07'))
  assert.deepEqual([monday.start, monday.end, monday.say], ['2026-12-12', '2026-12-13', 'el sábado 12 y el domingo 13 de diciembre de 2026'])
  assert.deepEqual(span('este fin de semana', at('2026-12-12')), ['2026-12-12', '2026-12-13', 1])
  const sunday = one('este finde', at('2026-12-13'))
  assert.deepEqual([sunday.start, sunday.end], ['2026-12-13', undefined])
  assert.deepEqual(span('el próximo finde', at('2026-12-12')), ['2026-12-19', '2026-12-20', 1])
  assert.deepEqual(span('el próximo fin de semana', at('2026-12-07')), ['2026-12-12', '2026-12-13', 1])
  assert.deepEqual(span('este finde', at('2026-12-31')), ['2027-01-02', '2027-01-03', 1])
})

const store = (goal: string, ficha?: any) => {
  const emitted: any[] = []
  const mission: any = { goal, display: 'ficha', template: 'trip', ficha }
  return { emitted, store: { mission: async () => mission, emit: async (event: any, patch: any) => { emitted.push({ event, patch }); Object.assign(mission, patch) } } as any }
}

test('P10: instrucciones con la fecha y lo entendido solo con dates.rule encendida; en sombra solo se registra', async () => {
  const goal = 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona'
  const { store: s } = store(goal)
  const now = () => at('2026-12-07')
  assert.equal(await datesInstructions({ store: s, now, dates: 'off' }, goal), '')
  assert.equal(await datesInstructions({ store: s, now }, goal), '')
  const logs: string[] = []
  const info = console.info
  console.info = (line: string) => { logs.push(line) }
  try { assert.equal(await datesInstructions({ store: s, now, dates: 'shadow' }, ''), '') } finally { console.info = info }
  assert.deepEqual(JSON.parse(logs[0]), { event: 'dates.shadow', resolved: [{ phrase: 'del 12 al 16', start: '2026-12-12', end: '2026-12-16', rule: 'sin mes: la próxima vez que ocurre el día de entrada' }] })
  const on = await datesInstructions({ store: s, now, dates: 'on' }, '¿Y si somos 4?')
  assert.match(on, /^\nHoy es lunes, 7 de diciembre de 2026 \(hora de Madrid\)\./)
  assert.match(on, /«del 12 al 16» → del 12 al 16 de diciembre de 2026 \(4 noches\) \[2026-12-12 a 2026-12-16\]/)
  assert.match(on, /Di siempre en la respuesta las fechas\s+exactas/)
  assert.doesNotMatch(datesBlock('sin fechas', at('2026-12-07'), 'Regla.'), /En este encargo/)
})

test('P10: un viaje arranca con los supuestos por defecto y la persona los cambia', async () => {
  const goal = 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas'
  const proposal = { template: 'trip' as const, title: 'Oviedo', facts: ['3 personas'] }
  const asked: any[] = []
  const off = store(goal)
  await fichaPropose.execute({ store: off.store, missionId: 'm1', ask: async (...a: any[]) => { asked.push(a) } } as any, proposal, 't1')
  assert.equal(off.emitted[0].event.proposal.assumptions, undefined, 'apagada: como antes')
  const on = store(goal)
  await fichaPropose.execute({ store: on.store, missionId: 'm1', dates: 'on', now: () => at('2026-12-07'), ask: async () => undefined } as any, proposal, 't2')
  const assumptions = on.emitted[0].event.proposal.assumptions
  assert.deepEqual(assumptions.map((a: any) => a.key), ['dates', 'rooms', 'taxes', 'breakfast'])
  assert.equal(assumptions[0].value, 'del 12 al 16 de diciembre de 2026 (4 noches)')
  assert.deepEqual(on.emitted[0].patch.ficha.assumptions, assumptions)
  assert.equal(fichaProposal.safeParse(on.emitted[0].event.proposal).success, true)
  // Si el agente ya trae supuestos, se respetan.
  const own = store(goal)
  await fichaPropose.execute({ store: own.store, missionId: 'm1', dates: 'on', ask: async () => undefined } as any,
    { ...proposal, assumptions: [{ key: 'rooms', label: 'Habitaciones', value: 'Una triple' }] }, 't3')
  assert.equal(own.emitted[0].event.proposal.assumptions.length, 1)
  // Cambio pedido por la persona.
  const ficha = on.emitted[0].patch.ficha
  const change = store(goal, ficha)
  const r = await assumptionSet.execute({ store: change.store } as any, { key: 'breakfast', label: 'Desayuno', value: 'Incluido' }, 't4')
  assert.equal(r.text, 'Supuesto guardado.')
  assert.deepEqual(change.emitted[0].event, { type: 'ficha.assumption', assumption: { key: 'breakfast', label: 'Desayuno', value: 'Incluido' } })
  assert.equal(change.emitted[0].patch.ficha.assumptions.find((a: any) => a.key === 'breakfast').value, 'Incluido')
  assert.equal(change.emitted[0].patch.ficha.assumptions.length, 4)
  assert.equal((await assumptionSet.execute({ store: store(goal).store } as any, { key: 'x', label: 'X', value: 'y' }, 't5')).error, true)
  assert.equal(decide('assumption_set').decision, 'allow')
})

test('P10: contrato de supuestos: claves únicas, máximo 8', () => {
  const base = { template: 'trip', title: 'Oviedo', facts: [] }
  assert.equal(fichaProposal.safeParse({ ...base, assumptions: [{ key: 'a', label: 'A', value: '1' }, { key: 'a', label: 'A', value: '2' }] }).success, false)
  let ficha = newFicha({ template: 'trip', title: 'Oviedo', facts: [] })
  for (let i = 0; i < 9; i++) ficha = setAssumption(ficha, { key: 'k' + 'abcdefghi'[i], label: 'L', value: 'v' })
  assert.equal(ficha.assumptions!.length, 8)
  assert.equal(setAssumption(ficha, { key: 'ka', label: 'L', value: 'otro' }).assumptions![0].value, 'otro')
})

test('P05: la hora del turno lleva la zona y su desfase, también en horario de verano y al cambiar de día', () => {
  assert.equal(clockLine(new Date('2026-12-08T09:32:00Z')), 'Hoy es martes, 8 de diciembre de 2026, 10:32 en Madrid (Europe/Madrid, UTC+01:00).')
  assert.equal(clockLine(new Date('2026-07-08T22:05:00Z')), 'Hoy es jueves, 9 de julio de 2026, 00:05 en Madrid (Europe/Madrid, UTC+02:00).')
  assert.equal(clockLine(new Date('2026-12-08T09:32:00Z'), 'UTC'), 'Hoy es martes, 8 de diciembre de 2026, 09:32 en UTC (UTC, UTC+00:00).')
})

test('Prueba en dev19: la ficha lleva solo las partes que pide el encargo y rechaza partes de otra plantilla', () => {
  const base = { template: 'trip' as const, title: 'Hotel en Oviedo', facts: ['3 personas'] }
  assert.deepEqual(newFicha({ ...base, parts: ['hotel'] }).sections.map(s => s.key), ['hotel'])
  assert.equal(newFicha(base).sections.length, 5)
  assert.equal(fichaProposal.safeParse({ ...base, parts: ['hotel'] }).success, true)
  assert.equal(fichaProposal.safeParse({ ...base, parts: ['options'] }).success, false)
})
