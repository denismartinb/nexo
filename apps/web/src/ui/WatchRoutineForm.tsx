import { useEffect, useRef } from 'react'
import type { EditableRoutine, RoutineInput } from './RoutineForm'

export function WatchRoutineForm({ rule, trigger, busy, error, save, close, history }: {
  rule: EditableRoutine; trigger: Extract<RoutineInput['trigger'], { kind: 'watch' }>
  busy: boolean; error: string; save(input: RoutineInput): void; close(): void; history?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} aria-labelledby="watch-routine-title" onCancel={event => { event.preventDefault(); close() }}>
    <form className="stack" onSubmit={event => {
      event.preventDefault()
      const values = new FormData(event.currentTarget)
      save({ title: String(values.get('title')), instruction: String(values.get('instruction')), timezone: rule.timezone,
        trigger: { kind: 'watch', url: String(values.get('url')), everyMinutes: Number(values.get('minutes')) } })
    }}>
      <h2 id="watch-routine-title">Editar rutina</h2>
      <label>Nombre <input required name="title" maxLength={100} defaultValue={rule.title} /></label>
      <label>Qué vigilar <textarea required name="instruction" maxLength={650} defaultValue={rule.instruction} /></label>
      <label>Página HTTPS <input required type="url" name="url" maxLength={500} defaultValue={trigger.url} /></label>
      <label>Intervalo (minutos) <input required type="number" name="minutes" min={1} max={10080} defaultValue={trigger.everyMinutes} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="card-top">
        {history && <button type="button" className="button secondary" onClick={history}>Ver historial</button>}
        <button type="button" className="button secondary" onClick={close}>Cancelar</button>
        <button type="submit" className="button primary" disabled={busy}>Guardar</button>
      </div>
    </form>
  </dialog>
}
