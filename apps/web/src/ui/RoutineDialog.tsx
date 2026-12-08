import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import s from './RoutineDialog.module.css'

export const days = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const dayOrder = [1, 2, 3, 4, 5, 6, 0]
const initials = ['D', 'L', 'M', 'X', 'J', 'V', 'S']
export type Frequency = 'daily' | 'weekdays' | 'weekly' | 'interval' | 'custom'
export type RoutineFields = { what: string; title?: string; timezone?: string; frequency: Frequency; day: number; hour: number; minute: number; everyMinutes?: number; expression?: string }
const modes = { daily: 'Todos los días', weekdays: 'Días laborables', weekly: 'Semanal', interval: 'Cada cierto tiempo', custom: 'Horario avanzado' }
const pad = (number: number) => String(number).padStart(2, '0')
export const routineTime = (hour: number, minute: number) => `${pad(hour)}:${pad(minute)}`

export function RoutineDialog({ editing, initial, allowWeekdays, allowInterval, busy, error, save, close, history, natural, proposed, extra }: {
  editing: boolean; initial: RoutineFields; allowWeekdays?: boolean; allowInterval?: boolean; busy: boolean; error: string;
  save: (fields: RoutineFields) => void; close: () => void; history?: () => void; natural?: ReactNode; proposed?: boolean; extra?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const title = useId()
  const [frequency, setFrequency] = useState(initial.frequency)
  const [day, setDay] = useState(initial.day)
  const [hour, setHour] = useState(pad(initial.hour))
  const [minute, setMinute] = useState(pad(initial.minute))
  const validTime = /^(\d|[01]\d|2[0-3])$/.test(hour) && /^(\d|[0-5]\d)$/.test(minute)
  const timed = frequency !== 'interval' && frequency !== 'custom'
  const when = frequency === 'weekly' ? 'Cada ' + days[day] : frequency === 'weekdays' ? 'De lunes a viernes' : 'Todos los días'
  useLayoutEffect(() => {
    const panel = dialog.current
    const scroller = body.current
    if (!panel || !scroller) return
    panel.showModal()
    panel.scrollTop = 0
    scroller.scrollTop = 0
    const viewport = window.visualViewport
    let frame = 0
    // El teclado puede mover la hoja después del scroll de foco de Safari.
    // Desplazamos sólo el cuerpo; cabecera y botones permanecen fuera del scroll.
    const revealFocus = () => {
      const field = document.activeElement
      if (!(field instanceof HTMLElement) || !scroller.contains(field) ||
        !field.matches('input,textarea,select') || (viewport && viewport.scale !== 1)) return
      const bounds = scroller.getBoundingClientRect()
      const rect = field.getBoundingClientRect()
      // CSS ya ancla y limita la hoja al visualViewport; ambos rects comparten coordenadas.
      const top = bounds.top + 12
      const bottom = bounds.bottom - 12
      if (bottom <= top) return
      if (rect.top < top) scroller.scrollTop += rect.top - top
      else if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(revealFocus) }
    const resize = new ResizeObserver(schedule)
    resize.observe(scroller)
    panel.addEventListener('focusin', schedule)
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      panel.removeEventListener('focusin', schedule)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      panel.close()
    }
  }, [])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const what = String(new FormData(event.currentTarget).get('what') ?? '').trim()
    const fields = new FormData(event.currentTarget)
    if (what && (!timed || validTime) && !busy) save({ what, frequency, day, hour: Number(hour), minute: Number(minute),
      ...(editing ? { title: String(fields.get('title')).trim(), timezone: String(fields.get('timezone')).trim() } : {}),
      everyMinutes: Number(fields.get('everyMinutes')), expression: String(fields.get('expression') ?? '').trim() })
  }
  return <dialog className={s.dialog} ref={dialog} aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}
    onClick={event => { if (event.target === event.currentTarget && !busy) close() }}>
    <form className={s.form} onSubmit={submit}>
      <header><h2 id={title} tabIndex={-1} autoFocus>{editing ? 'Editar rutina' : 'Crear rutina'}</h2>
        <p>Elige qué quieres que haga Brisa y cuándo.</p></header>
      <div className={s.body} ref={body}>
      {proposed && <p className={s.summary} role="status">Cambios preparados. Revisa la configuración antes de guardarlos.</p>}
      {natural}
      <fieldset disabled={busy}>
      {editing && <label className={s.field}>Nombre de la rutina<input name="title" defaultValue={initial.title} required maxLength={100} /></label>}
      <label className={s.field}>Qué hacer
        <input name="what" defaultValue={initial.what} placeholder="Ej. Revisa los pedidos de la tienda" required maxLength={650} />
      </label>
      <fieldset><legend>Frecuencia</legend><div className={s.options}>
        {(['daily', ...(allowWeekdays ? ['weekdays'] as const : []), 'weekly', ...(allowInterval ? ['interval', 'custom'] as const : [])] as const).map(mode => <button key={mode}
          type="button" aria-pressed={mode === frequency} onClick={() => setFrequency(mode)}>{modes[mode]}</button>)}
      </div></fieldset>
      {frequency === 'weekly' && <fieldset><legend>Día de la semana</legend><div className={s.days}>
        {dayOrder.map(value => <button key={value} type="button" aria-pressed={value === day} aria-label={days[value]}
          onClick={() => setDay(value)}>{initials[value]}</button>)}
      </div></fieldset>}
      {timed && <fieldset><legend>A qué hora</legend><div className={s.time}>
        <input type="text" inputMode="numeric" aria-label="Hora" value={hour} maxLength={2} pattern="([01]?[0-9]|2[0-3])" required onChange={event => setHour(event.target.value)} />
        <span aria-hidden="true">:</span>
        <input type="text" inputMode="numeric" aria-label="Minutos" value={minute} maxLength={2} pattern="([0-5]?[0-9])" required onChange={event => setMinute(event.target.value)} />
        <small>Formato de 24 horas</small>
      </div></fieldset>}
      {frequency === 'interval' && <label className={s.field}>Cada cuántos minutos<input name="everyMinutes" type="number" min={1} max={10080} required defaultValue={initial.everyMinutes ?? 5} /></label>}
      {frequency === 'custom' && <label className={s.field}>Horario avanzado (cron)<input name="expression" defaultValue={initial.expression} required maxLength={100} /><small>Cinco campos: minuto, hora, día, mes y día de la semana.</small></label>}
      {editing && <label className={s.field}>Zona horaria<input name="timezone" defaultValue={initial.timezone ?? 'Europe/Madrid'} required maxLength={100} /></label>}
      {extra}
      {timed && validTime && <p className={s.summary} aria-live="polite">{when} a las {routineTime(Number(hour), Number(minute))} se ejecutará esta rutina.</p>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      </div>
      <footer>{history && <button className="button secondary" type="button" disabled={busy} onClick={history}>Ver historial</button>}
        <button className="button secondary" type="button" disabled={busy} onClick={close}>Cancelar</button>
        <button className="button primary" disabled={busy}>{editing ? 'Guardar cambios' : 'Guardar rutina'}</button></footer>
    </form>
  </dialog>
}
