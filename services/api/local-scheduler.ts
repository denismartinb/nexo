import { sanitizeModelDiagnosticText } from './model.ts'

type Timer = { unref(): unknown }
type IntervalFactory = (callback: () => void, milliseconds: number) => Timer

export function startInProcessMissionTick(tick: () => Promise<unknown>, intervalFactory: IntervalFactory =
  (callback, milliseconds) => setInterval(callback, milliseconds)) {
  const reportFailure = (error: unknown) => console.warn(JSON.stringify({
    event: 'mission.local_scheduler_failed',
    error_class: error instanceof Error ? error.constructor.name : typeof error,
    error_message: sanitizeModelDiagnosticText(error instanceof Error ? error.message : String(error)).slice(0, 200),
  }))
  const timer = intervalFactory(() => {
    try {
      void tick().catch(reportFailure)
    } catch (error) {
      reportFailure(error)
    }
  }, 2_000)
  timer.unref()
  return timer
}
