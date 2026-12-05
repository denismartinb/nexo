import { useState } from 'react'
import type { FormEvent } from 'react'
import { RichResponse } from './rich-response'

type Source = { title: string; url: string }
type Message = { role: 'user' | 'assistant'; text: string; sources?: Source[]; missionId?: string; failed?: boolean }
export type Thread = { id: string; title: string; messages: Message[]; provider?: 'gemini' | 'claude' }
export type ThreadItem = Pick<Thread, 'id' | 'title'>

export async function readConversation(response: Response, receive: (event: string, data: unknown) => void) {
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('No se pudo abrir la conversación.')
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '', finished = false
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      let end: number
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const event = /^event: (.+)$/m.exec(frame)?.[1]
        const data = /^data: (.+)$/m.exec(frame)?.[1]
        if (!event || !data) continue
        receive(event, JSON.parse(data))
        if (['answer', 'mission', 'error'].includes(event)) finished = true
      }
    }
    if (!finished) throw new Error('La conexión se cerró antes de terminar la respuesta.')
  } finally { reader.releaseLock() }
}

export function LiveConversation({ thread, preview, busy, send, openMission, convert, reset }: {
  thread: Thread; preview: string; busy: boolean; send(text: string): void; openMission(id: string): void; convert(): void; reset(): void
}) {
  const [question, setQuestion] = useState('')
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!question.trim() || busy) return
    send(question.trim())
    setQuestion('')
  }
  return <section className="panel outputs" aria-label="Conversación">
    <div className="outputs-head"><h2>Conversación</h2><button className="button secondary compact" disabled={busy} onClick={reset}>Nueva conversación</button></div>
    <div className="output-body mission-chat stack">
      {thread.messages.map((message, index) => <article key={index}>
        <span>{message.role === 'user' ? 'Tú' : 'Nexo'}</span>
        {message.role === 'assistant' && !message.failed ? <RichResponse text={message.text} /> : <p className="live-text" role={message.failed ? 'alert' : undefined}>{message.text}</p>}
        {message.sources?.length ? <ul>{message.sources.map(source => <li key={source.url}>
          <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
        </li>)}</ul> : null}
        {message.missionId && <button className="button secondary compact" onClick={() => openMission(message.missionId!)}>Abrir misión</button>}
      </article>)}
      {busy && <article><span>Nexo</span><p className="live-text">{preview || 'Preparando respuesta…'}</p></article>}
      <form className="form-stack" onSubmit={submit}>
        <label>Continúa la conversación<textarea rows={2} maxLength={900} value={question} onChange={event => setQuestion(event.target.value)} required /></label>
        <div className="card-top"><button className="button primary" disabled={busy}>Enviar</button>
          <button type="button" className="button secondary" disabled={busy} onClick={convert}>Convertir en misión</button></div>
      </form>
    </div>
  </section>
}
