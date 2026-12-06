import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { optionalRequest, post, request, sessionUserKey } from '../client'
import s from './MemoryReview.module.css'

type Memory = { id: string; text: string }
type Review = { enabled: boolean; suggestions: { id: string; title: string }[] }
const memoryKey = () => ['brisa', sessionUserKey(), 'memory']
const reviewKey = () => ['brisa', sessionUserKey(), 'suggestions']

function useReview(active = true) {
  return useQuery({
    queryKey: reviewKey(), enabled: active, staleTime: 0,
    queryFn: async ({ signal }) => await optionalRequest<Review>('me/suggestions', { signal }) ?? null,
    refetchInterval: query => query.state.data?.enabled ? 15_000 : false,
  })
}

export function HomeSuggestions({ open, active }: { open: (id: string) => void; active: boolean }) {
  const cache = useQueryClient()
  const review = useReview(active)
  const choose = useMutation({
    mutationFn: ({ id, choice }: { id: string; choice: 'accept' | 'dismiss' }) => post<{ missionId?: string }>('me/suggestions/' + id, { choice }),
    onSuccess: result => {
      void cache.invalidateQueries({ queryKey: reviewKey() })
      void cache.invalidateQueries({ queryKey: memoryKey() })
      if (result.missionId) open(result.missionId)
    },
  })
  if (!review.data?.suggestions.length) return null
  return <section className={s.suggestions} aria-label="Sugerencias de tu repaso">
    <h2>Sugerencias de tu repaso</h2>
    <ul>{review.data.suggestions.map(item => <li className="surface stack" key={item.id}>
      <strong>{item.title}</strong>
      <div className={s.actions}>
        <button className="button" disabled={choose.isPending} onClick={() => choose.mutate({ id: item.id, choice: 'accept' })}>Hazlo</button>
        <button className="button" disabled={choose.isPending} onClick={() => choose.mutate({ id: item.id, choice: 'dismiss' })}>No me interesa</button>
      </div>
    </li>)}</ul>
    {choose.error && <p role="alert">{choose.error.message}</p>}
  </section>
}

export function MemoryReviewSettings() {
  const cache = useQueryClient()
  const memories = useQuery({ queryKey: memoryKey(), queryFn: async ({ signal }) => await optionalRequest<Memory[]>('me/memory', { signal }) ?? null })
  const review = useReview()
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<string>()
  const save = useMutation({
    mutationFn: async ({ id, text }: { id?: string; text?: string }) => {
      if (id && text === undefined) return request('me/memory/' + id, { method: 'DELETE' })
      if (id) return request('me/memory/' + id, { method: 'PATCH', body: JSON.stringify({ text }), headers: { 'Content-Type': 'application/json' } })
      return post('me/memory', { text })
    },
    onSuccess: (_result, vars) => {
      if (vars.text !== undefined || vars.id === editing) { setDraft(''); setEditing(undefined) }
      void cache.invalidateQueries({ queryKey: memoryKey() })
    },
  })
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => request<Review>('me/review', { method: 'PATCH', body: JSON.stringify({ enabled }), headers: { 'Content-Type': 'application/json' } }),
    onSuccess: data => { cache.setQueryData(reviewKey(), data); void cache.invalidateQueries({ queryKey: reviewKey() }) },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (draft.trim()) save.mutate({ id: editing, text: draft.trim() })
  }
  if (memories.data === null && review.data === null) return null
  return <>
    <section className="surface stack">
      <h3>Memoria</h3>
      <p>Guarda preferencias que quieras aplicar a futuras misiones. No incluyas contraseñas ni datos de pago.</p>
      {memories.isPending && <p role="status">Leyendo tus recuerdos…</p>}
      {memories.error && <p role="alert">{memories.error.message}</p>}
      {memories.data?.length === 0 && <p className="muted">Todavía no hay recuerdos.</p>}
      {memories.data?.length ? <ul className={s.memories}>{memories.data.map(item => <li key={item.id}>
        <p>{item.text}</p><div className={s.actions}>
          <button className="button" disabled={save.isPending} aria-label={'Editar: ' + item.text} onClick={() => { setEditing(item.id); setDraft(item.text) }}>Editar</button>
          <button className="button" disabled={save.isPending} aria-label={'Borrar: ' + item.text} onClick={() => save.mutate({ id: item.id })}>Borrar</button>
        </div>
      </li>)}</ul> : null}
      <form className="stack" onSubmit={submit}>
        <label className="field">{editing ? 'Editar recuerdo' : 'Nuevo recuerdo'}
          <input value={draft} onChange={event => setDraft(event.target.value)} maxLength={500} disabled={save.isPending} required />
        </label>
        <div className={s.actions}>
          <button className="button" disabled={save.isPending || !draft.trim()}>{editing ? 'Guardar cambios' : 'Añadir recuerdo'}</button>
          {editing && <button type="button" className="button" onClick={() => { setDraft(''); setEditing(undefined) }}>Cancelar</button>}
        </div>
      </form>
      {save.error && <p role="alert">{save.error.message}</p>}
    </section>
    <section className="surface stack">
      <h3>Repaso proactivo</h3>
      <label className={s.toggle}><input type="checkbox" disabled={!review.data || toggle.isPending} checked={review.data?.enabled ?? false}
        onChange={event => toggle.mutate(event.target.checked)} /> Activar repaso diario</label>
      <p>El repaso solo propone tareas en Inicio. No realiza acciones externas.</p>
      {(toggle.error || review.error) && <p role="alert">{(toggle.error ?? review.error)?.message}</p>}
    </section>
  </>
}
