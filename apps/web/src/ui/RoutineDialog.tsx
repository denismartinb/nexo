import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import s from './RoutineDialog.module.css'

export const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const dayOrder = [1, 2, 3, 4, 5, 6, 0]
const initials = ['D', 'L', 'M', 'X', 'J', 'V', 'S']
export type Frequency = 'daily' | 'weekdays' | 'weekly'
export type RoutineFields = { what: string; frequency: Frequency; day: number; hour: number; minute: number }
const modes = { daily: 'Todos los días', weekdays: 'Días laborables', weekly: 'Semanal' }
const pad = (number: number) => String(number).padStart(2, '0')
export const routineTime = (hour: number, minute: number) => `${pad(hour)}:${pad(minute)}`

export function RoutineDialog({ editing, initial, allowWeekdays, busy, error, save, close }: {
  editing: boolean; initial: RoutineFields; allowWeekdays?: boolean; busy: boolean; error: string;
  save: (fields: RoutineFields) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [frequency, setFrequency] = useState(initial.frequency)
  const [day, setDay] = useState(initial.day)
  const [hour, setHour] = useState(pad(initial.hour))
  const [minute, setMinute] = useState(pad(initial.minute))
  const validTime = /^(\d|[01]\d|2[0-3])$/.test(hour) && /^(\d|[0-5]\d)$/.test(minute)
  const when = frequency === 'weekly' ? 'Cada ' + days[day] : frequency === 'weekdays' ? 'De lunes a viernes' : 'Todos los días'
  useLayoutEffect(() => {
    const panel = dialog.current
    panel?.showModal()
    return () => panel?.close()
  }, [])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const what = String(new FormData(event.currentTarget).get('what') ?? '').trim()
    if (what && validTime && !busy) save({ what, frequency, day, hour: Number(hour), minute: Number(minute) })
  }
  return <dialog className={s.dialog} ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClick={event => { if (event.target === event.currentTarget && !busy) close() }}>
    <form className={s.form} onSubmit={submit}>
      <header><h2 id={title} tabIndex={-1} autoFocus>{editing ? 'Editar rutina' : 'Crear rutina'}</h2>
        <p>Elige qué quieres que haga Brisa y cuándo.</p></header>
      <label className={s.field}>Qué hacer
        <input name="what" defaultValue={initial.what} placeholder="Ej. Revisa los pedidos de la tienda" required maxLength={600} />
      </label>
      <fieldset><legend>Frecuencia</legend><div className={s.options}>
        {(['daily', ...(allowWeekdays ? ['weekdays'] as const : []), 'weekly'] as const).map(mode => <button key={mode}
          type="button" aria-pressed={mode === frequency} onClick={() => setFrequency(mode)}>{modes[mode]}</button>)}
      </div></fieldset>
      {frequency === 'weekly' && <fieldset><legend>Día de la semana</legend><div className={s.days}>
        {dayOrder.map(value => <button key={value} type="button" aria-pressed={value === day} aria-label={days[value]}
          onClick={() => setDay(value)}>{initials[value]}</button>)}
      </div></fieldset>}
      <fieldset><legend>A qué hora</legend><div className={s.time}>
        <input type="text" inputMode="numeric" aria-label="Hora" value={hour} maxLength={2} pattern="([01]?[0-9]|2[0-3])" required onChange={event => setHour(event.target.value)} />
        <span aria-hidden="true">:</span>
        <input type="text" inputMode="numeric" aria-label="Minutos" value={minute} maxLength={2} pattern="([0-5]?[0-9])" required onChange={event => setMinute(event.target.value)} />
        <small>Formato de 24 horas</small>
      </div></fieldset>
      {validTime && <p className={s.summary} aria-live="polite">{when} a las {routineTime(Number(hour), Number(minute))} se ejecutará esta rutina.</p>}
      {error && <p role="alert">{error}</p>}
      <footer><button className="button secondary" type="button" disabled={busy} onClick={close}>Cancelar</button>
        <button className="button primary" disabled={busy}>{editing ? 'Guardar cambios' : 'Guardar rutina'}</button></footer>
    </form>
  </dialog>
}
