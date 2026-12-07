import { useEffect, useRef, useState } from 'react'
import { money, type OutputProps } from './types'

function MiniApp({ output }: OutputProps) {
  if (output.component !== 'mini_app') return null
  return <Calculator {...output.props} />
}
function Calculator({ kind, amount: initial, rate = 3, years: initialYears = 25, people: initialPeople = 2 }: { kind: string; amount: number; rate?: number; years?: number; people?: number }) {
  const [amount, setAmount] = useState(initial), [years, setYears] = useState(initialYears), [people, setPeople] = useState(initialPeople)
  const monthlyRate = rate / 1200, periods = years * 12
  const payment = kind === 'mortgage' ? monthlyRate ? amount * monthlyRate / (1 - Math.pow(1 + monthlyRate, -periods)) : amount / periods : kind === 'split' ? amount / people : amount / 12
  return <div className="nx-calculator"><output aria-live="polite">{money(payment)}<small>{kind === 'split' ? 'por persona' : 'al mes'}</small></output>
    <label>Importe · {money(amount)}<input aria-label="Importe" type="range" min="0" max={Math.max(initial * 2, 1000)} step={Math.max(1, Math.round(initial / 1000))} value={amount} onChange={e => setAmount(Number(e.target.value))} /></label>
    {kind === 'mortgage' && <label>Plazo · {years} años<input aria-label="Años" type="range" min="1" max="40" value={years} onChange={e => setYears(Number(e.target.value))} /></label>}
    {kind === 'split' && <label>Personas<input aria-label="Personas" type="number" min="1" max="1000" value={people} onChange={e => setPeople(Math.min(1000, Math.max(1, Number(e.target.value))))} /></label>}
    {kind === 'mortgage' && <small>Estimación al {rate} % TIN. No incluye gastos ni seguros.</small>}</div>
}
function LiveOutput({ output }: OutputProps) {
  const initial = output.component === 'live' ? output.props : { value: 0, updatedAt: 0, unit: '', stream: undefined }
  const [current, setCurrent] = useState(initial)
  useEffect(() => {
    setCurrent(initial)
    if (!initial.stream) return
    const events = new EventSource(initial.stream)
    let latest: { value: number; updatedAt: number } | undefined
    events.onmessage = event => { try { const next = JSON.parse(event.data); if (typeof next.value === 'number' && Number.isFinite(next.value) && typeof next.updatedAt === 'number') latest = next } catch {} }
    const timer = setInterval(() => { if (latest) { const update = latest; setCurrent(previous => update.updatedAt >= previous.updatedAt ? { ...previous, ...update } : previous); latest = undefined } }, 1000)
    return () => { clearInterval(timer); events.close() }
  }, [initial.stream, initial.value, initial.updatedAt])
  return <div className="nx-live-number"><strong aria-live="polite">{current.value.toLocaleString('es-ES')} <small>{current.unit}</small></strong><span>Actualizado · {new Date(current.updatedAt).toLocaleTimeString('es-ES')}</span></div>
}
export function InteractiveOutput({ output, onAction }: OutputProps) {
  const [answer, setAnswer] = useState<number>(), [split, setSplit] = useState(50), [mobile, setMobile] = useState(true)
  const [source, setSource] = useState<number>(), [emailBody, setEmailBody] = useState(output.component === 'email' ? output.props.body : '')
  const [emailSubject, setEmailSubject] = useState(output.component === 'email' ? output.props.subject : '')
  const sourceSheet = useRef<HTMLDialogElement>(null)
  switch (output.component) {
    case 'web': return <><div className="nx-output-actions"><button aria-pressed={mobile} onClick={() => setMobile(true)}>Móvil</button><button aria-pressed={!mobile} onClick={() => setMobile(false)}>Escritorio</button></div><div className={'nx-web-frame ' + (mobile ? 'is-mobile' : '')}><iframe title={output.props.title} src={output.props.previewUrl} sandbox="" referrerPolicy="no-referrer" loading="lazy" /></div><button onClick={() => onAction?.({ action: 'publish', payload: output.props.artifactId, requiresApproval: true })}>Publicar</button>{output.props.publishedUrl && <a href={output.props.publishedUrl} target="_blank" rel="noopener noreferrer">Visitar web ↗</a>}</>
    case 'live': return <LiveOutput output={output} />
    case 'email': return <div className="nx-email"><span>Para: {output.props.to}</span><label>Asunto<input value={emailSubject} onChange={e => setEmailSubject(e.target.value)} /></label><label>Mensaje<textarea value={emailBody} onChange={e => setEmailBody(e.target.value)} /></label><button onClick={() => onAction?.({ action: 'send_email', payload: { ...output.props, subject: emailSubject, body: emailBody }, requiresApproval: true })}>Enviar · necesita tu OK</button></div>
    case 'steps': return <ol className="nx-output-steps">{output.props.items.map(item => <li key={item.id}><span aria-label={item.done ? 'Hecho' : 'Pendiente'}>{item.done ? '✓' : '○'}</span><p>{item.text}<small>{item.owner === 'user' ? 'Necesita tu ayuda' : 'Lo hace Nexo'}</small></p>{!item.done && item.owner === 'user' && <button onClick={() => onAction?.({ action: 'complete_step', payload: item.id })}>Hecho</button>}</li>)}</ol>
    case 'sources': return <><p className="nx-source-body">{output.props.body}{output.props.sources.map((item, i) => <sup key={i}><button aria-label={'Fuente ' + (i + 1) + ': ' + item.title} onClick={() => { setSource(i); sourceSheet.current?.showModal() }}>{i + 1}</button></sup>)}</p><dialog ref={sourceSheet} className="nx-source-sheet"><button autoFocus aria-label="Cerrar fuente" onClick={() => sourceSheet.current?.close()}>×</button>{source !== undefined && <><h4>{output.props.sources[source].title}</h4><p>{output.props.sources[source].excerpt}</p><a href={output.props.sources[source].url} target="_blank" rel="noopener noreferrer">Leer fuente ↗</a></>}</dialog></>
    case 'event': return <div className="nx-event"><div className="nx-event-date"><strong>{new Date(output.props.start).getDate()}</strong>{new Date(output.props.start).toLocaleDateString('es-ES', { month: 'short' })}</div><div><p>{new Date(output.props.start).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' })}</p><small>{output.props.location}</small><p>{output.props.description}</p><button onClick={() => onAction?.({ action: 'add_calendar_event', payload: output.props })}>Añadir al calendario</button></div></div>
    case 'quiz': return <div className="nx-quiz"><p>{output.props.question}</p>{output.props.answers.map((a, i) => <button key={i} aria-pressed={answer === i} disabled={answer !== undefined} onClick={() => setAnswer(i)}>{String.fromCharCode(65 + i)} · {a}</button>)}{answer !== undefined && <p role="status"><strong>{answer === output.props.correct ? '¡Correcto!' : 'La respuesta es ' + output.props.answers[output.props.correct] + '.'}</strong> {output.props.explanation}</p>}</div>
    case 'before_after': return <div className="nx-before-after"><div className="nx-before-images"><img src={output.props.before} alt={'Antes · ' + output.props.alt} /><img src={output.props.after} alt={'Después · ' + output.props.alt} style={{ clipPath: `inset(0 0 0 ${split}%)` }} /><span style={{ left: split + '%' }} /></div><label>Antes / Después<input type="range" min="0" max="100" value={split} onChange={e => setSplit(Number(e.target.value))} /></label></div>
    case 'audio': return <div className="nx-audio"><div className="nx-waveform" aria-hidden="true">{Array.from({ length: 52 }, (_, i) => <i key={i} style={{ height: (8 + (Math.sin(i * 2.4) + 1) * 18) + 'px' }} />)}</div><audio src={output.props.src} controls preload="metadata">Tu navegador no puede reproducir este audio.</audio><details><summary>Leer transcripción</summary><p>{output.props.transcript}</p></details></div>
    case 'mini_app': return <MiniApp output={output} />
    case 'achievement': return <div className="nx-achievement"><div className="nx-particles" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ '--angle': (i * 30) + 'deg' } as React.CSSProperties} />)}</div><strong>{output.props.value}</strong><p>{output.props.detail}</p></div>
    default: return null
  }
}
