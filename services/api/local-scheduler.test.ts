import assert from 'node:assert/strict'
import test from 'node:test'
import { startInProcessMissionTick } from './local-scheduler.ts'

test('programa el tick de misiones cada dos segundos, libera el proceso y registra errores', async () => {
  let callback: (() => void) | undefined
  let delay: number | undefined
  let unref = false
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => { warnings.push(String(args[0])) }
  try {
    startInProcessMissionTick(async () => { throw new Error('fallo del tick') }, (run, milliseconds) => {
      callback = run
      delay = milliseconds
      return { unref() { unref = true } }
    })
    assert.equal(delay, 2_000)
    assert.equal(unref, true)
    callback!()
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.deepEqual(JSON.parse(warnings[0]!), {
      event: 'mission.local_scheduler_failed',
      error_class: 'Error',
      error_message: 'fallo del tick',
    })
  } finally {
    console.warn = originalWarn
  }
})
