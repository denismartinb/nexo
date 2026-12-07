import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { localRoutine } from './routes/local-routines.ts'

test('una rutina diaria conserva los dos puntos y programa la primera ejecución futura', () => {
  const routine = localRoutine('recuérdame todos los días a las 9:00 revisar el correo', new Date(2026, 4, 4, 10))
  assert.equal(routine.title, 'revisar el correo')
  assert.equal(routine.everyMinutes, 1440)
  assert.equal(+routine.next, +new Date(2026, 4, 5, 9))
})

test('todos los lunes conserva día y hora; 9:75 no se acepta', () => {
  const routine = localRoutine('Todos los lunes a las 9:30, preparar el informe', new Date(2026, 4, 4, 10))
  assert.equal(routine.everyMinutes, 10080)
  assert.equal(+routine.next, +new Date(2026, 4, 11, 9, 30))
  assert.throws(() => localRoutine('Cada lunes a las 9:75, preparar el informe', new Date()), /00:00/)
})
