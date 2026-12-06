import { useState } from 'react'
import type { FormEvent } from 'react'
import { BarChart, RichResponse } from './rich-response'

type Source = { title: string; url: string }
type Artifact = { title: string; version: number }
export type Answer = { text: string; sources?: Source[]; chart?: { title: string; points: { label: string; value: number }[] }; artifact?: Artifact; image?: string }
type Message = Answer & { role: 'user' | 'assistant'; missionId?: string; failed?: boolean }
export type Thread = { id: string; title: string; messages: Message[]; provider?: 'gemini' | 'claude'; artifacts?: Artifact[]; activeArtifact?: number }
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

export function LiveConversation({ thread, preview, busy, draftingArtifact, artifactDraft, send, generateImage, openMission, convert, reset, restoreArtifact }: {
  thread: Thread; preview: string; busy: boolean; draftingArtifact: boolean; artifactDraft: string; send(text: string): void; openMission(id: string): void;
  generateImage?(text: string): void; convert(): void; reset(): void; restoreArtifact(version: number): void
}) {
  const [question, setQuestion] = useState('')
  const [version, setVersion] = useState<number>()
  const [compare, setCompare] = useState(false)
  const [pickedImage, setPickedImage] = useState<string>()
  const shown = version ?? thread.activeArtifact
  const artifactPath = '/v1/threads/' + thread.id + '/artifacts/'
  const imagePath = '/v1/threads/' + thread.id + '/images/'
  const currentImage = pickedImage ?? (!draftingArtifact && !shown ? [...thread.messages].reverse().find(message => message.image)?.image : undefined)
  function description(index: number) { return thread.messages[index - 1]?.text ?? 'Imagen generada por Nexo' }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!question.trim() || busy) return
    setVersion(undefined)
    setPickedImage(undefined)
    send(question.trim())
    setQuestion('')
  }
  return <section className="panel outputs" aria-label="Conversación">
    <div className="outputs-head"><h2>Conversación</h2><button className="button secondary compact" disabled={busy} onClick={reset}>Nueva conversación</button></div>
    <div className={'output-body' + (shown || draftingArtifact || currentImage ? ' demo-columns' : '')}>
    <div className="mission-chat stack">
      {thread.messages.map((message, index) => <article key={index}>
        <span>{message.role === 'user' ? 'Tú' : 'Nexo'}</span>
        {message.role === 'assistant' && !message.failed ? <RichResponse text={message.text} /> : <p className="live-text" role={message.failed ? 'alert' : undefined}>{message.text}</p>}
        {message.chart && <BarChart {...message.chart} />}
        {message.artifact && <button className="button secondary compact" onClick={() => { setPickedImage(undefined); setVersion(message.artifact!.version) }}>Ver {message.artifact.title} · v{message.artifact.version}</button>}
        {message.image && <><img src={imagePath + message.image} alt={description(index)} loading="lazy" />
          <button type="button" className="button secondary compact" onClick={() => setPickedImage(message.image)}>Ver imagen en el Lienzo</button></>}
        {message.sources?.length ? <ul>{message.sources.map(source => <li key={source.url}>
          <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
        </li>)}</ul> : null}
        {message.missionId && <button className="button secondary compact" onClick={() => openMission(message.missionId!)}>Abrir misión</button>}
      </article>)}
      {busy && <article><span>Nexo</span><p className="live-text">{preview || 'Preparando respuesta…'}</p></article>}
      <form className="form-stack" onSubmit={submit}>
        <label>Continúa la conversación<textarea rows={2} maxLength={900} value={question} onChange={event => setQuestion(event.target.value)} required /></label>
        <div className="card-top"><button className="button primary" disabled={busy}>Enviar</button>
          {generateImage && <button type="button" className="button secondary" disabled={busy || !question.trim()}
            title="Solo la descripción se envía a Gemini en Bélgica; la imagen queda privada en la misma región."
            onClick={() => { generateImage(question.trim()); setPickedImage(undefined); setQuestion('') }}>Generar imagen</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={convert}>Convertir en misión</button></div>
      </form>
    </div>
    {(shown || draftingArtifact || currentImage) && <aside className="stack" aria-label="Lienzo de la conversación">
      <div className="card-top"><h3>Lienzo</h3>{!currentImage && thread.activeArtifact && <span className="badge">v{thread.activeArtifact} activa</span>}</div>
      {currentImage && <img src={imagePath + currentImage} alt={description(thread.messages.findIndex(message => message.image === currentImage))} />}
      {draftingArtifact && <p role="status">Generando artefacto…</p>}
      {artifactDraft && <iframe className="demo-preview" title="Borrador del artefacto" sandbox="" srcDoc={artifactDraft} />}
      {shown && !currentImage && <>
        <label>Versión <select value={shown} onChange={event => setVersion(Number(event.target.value))}>
          {thread.artifacts?.map(item => <option key={item.version} value={item.version}>v{item.version} · {item.title}</option>)}
        </select></label>
        <iframe className="demo-preview" title={'Artefacto v' + shown} sandbox="" src={artifactPath + shown + '/preview'} />
        {compare && shown !== 1 && <iframe className="demo-preview" title="Artefacto v1 de referencia" sandbox="" src={artifactPath + '1/preview'} />}
        <div className="prompt-row">
          <button className="button secondary compact" disabled={shown === 1} aria-pressed={compare && shown !== 1} onClick={() => setCompare(!compare)}>Comparar con v1</button>
          <button className="button secondary compact" disabled={shown === thread.activeArtifact || busy} onClick={() => restoreArtifact(shown)}>Restaurar v{shown}</button>
          <a className="button secondary compact" href={artifactPath + shown + '/download'}>Exportar HTML</a>
        </div>
      </>}
    </aside>}
    </div>
  </section>
}
