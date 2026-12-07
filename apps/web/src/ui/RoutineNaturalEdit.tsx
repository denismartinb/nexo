import { useState } from 'react'
import s from './RoutineDialog.module.css'

export function RoutineNaturalEdit({ busy, propose }: { busy: boolean; propose: (text: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  return <details>
    <summary>Editar con lenguaje natural</summary>
    <label className={s.field}>Qué quieres cambiar
      <textarea value={text} onChange={event => setText(event.target.value)} maxLength={2000} disabled={busy}
        placeholder="Por ejemplo: consulta el precio de Bitcoin cada 10 minutos" />
    </label>
    <button className="button secondary" type="button" disabled={busy || !text.trim()} onClick={async () => {
      setError('')
      try { await propose(text.trim()) }
      catch (reason) { setError(reason instanceof Error ? reason.message : 'No he podido preparar los cambios. Inténtalo de nuevo.') }
    }}>{busy ? 'Preparando cambios…' : 'Preparar cambios'}</button>
    <p>Revisa la configuración y pulsa Guardar cambios para aplicarla.</p>
    {error && <p role="alert">{error}</p>}
  </details>
}
