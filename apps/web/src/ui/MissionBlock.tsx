import { Fragment, lazy, Suspense, useMemo, useState } from 'react'
import type { AttentionItem } from '@nexo/contracts'
import type { Mission } from '../mission-types'
import { activeNodes } from '../mission-utils'
import { RichResponse } from '../rich-response'
import { richBlocks } from '../rich-content'
import { extractHtmlDocument, sandboxedDocument } from '../web-preview'
import { artifactRevision, latestWebArtifact } from '../project-artifact'
import { copy } from '../copy/es'
import { ParticleOrb, type ParticleZState } from './ParticleZ'
import { ApprovalCard } from './ApprovalCard'
import { approvalDetails } from '../brisa/approval'
import { missionBlockMessage } from '../brisa/mission-message'
import s from './Thread.module.css'

const DeliverableCards = lazy(() => import('../brisa/Deliverables').then(module => ({ default: module.DeliverableCards })))

export type ResultKind = 'document' | 'web' | 'browser' | `artifact/${string}`
export type MissionActions = {
  openResult: (mission: Mission, kind: ResultKind) => void;
  resolve: (id: AttentionItem['id'], choice: string, edit?: string, remember?: boolean) => void;
  reply: (mission: Mission) => void; control: (id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => void; busy: boolean;
}
const dollars = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD' })
export const resultText = (mission: Mission) => mission.result ?? Object.values(mission.steps).flatMap(step => step.output ? [step.output] : []).at(-1) ?? ''
export const resultHtml = (mission: Mission) => extractHtmlDocument(resultText(mission)) ?? mission.chat.slice().reverse().flatMap(message =>
  message.role === 'assistant' ? [extractHtmlDocument(message.text)] : []).find((html): html is string => !!html)

export function AgentsPanel({ mission }: { mission: Mission }) {
  const nodes = activeNodes(mission)
  if (!nodes.length) return null
  const done = nodes.filter(node => mission.steps[node.id]?.state === 'done').length
  const percent = Math.round(done / nodes.length * 100)
  return <section className={s.agents} aria-label={copy.agents}><header><span>{copy.agents}</span><strong>{percent}%</strong></header>
    <div>{nodes.map(node => {
      const state = mission.steps[node.id]?.state ?? 'queued'
      const executing = mission.activity?.stepIds.includes(node.id) && state === 'queued'
      const label = executing ? 'En curso' : ({ queued: 'En cola', running: 'En curso', done: 'Hecho', waiting: 'Necesita tu OK', rejected: 'No autorizado', failed: 'Incompleto' } as Record<string, string>)[state]
      return <div className={s.agent} key={node.id}><div><span>{node.title}</span><small>{label}</small></div>
        <progress aria-label={node.title} max={1} {...(executing ? {} : { value: state === 'done' ? 1 : 0 })} /></div>
    })}</div>
  </section>
}

export function ResultCard({ mission, open }: { mission: Mission; open: MissionActions['openResult'] }) {
  const html = resultHtml(mission)
  const text = resultText(mission)
  const [failedImage, setFailedImage] = useState(false)
  const preview = useMemo(() => richBlocks(text.slice(0, 3000)).flatMap(block => block.kind === 'heading' || block.kind === 'paragraph' ? [block.text] : block.kind === 'list' ? block.items : [])
    .join(' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|`/g, '').slice(0, 180), [text])
  const artifact = latestWebArtifact(mission.events)
  const hasPreview = !!artifact || !!html || !!mission.projectBuild
  if (!text && !hasPreview) return null
  return <article className={s.result}>
    {hasPreview ? <><div className={s.url}><span aria-hidden="true" />Vista previa · privada</div><div className={s.thumbnail}>
      {artifact ? <p>{artifact.artifact.title} · v{artifact.artifact.version}</p>
        : mission.projectBuild && !failedImage ? <img src={`/v1/projects/${mission.id}/screenshot?digest=${mission.projectBuild.digest}`} alt="Vista previa real de tu web" onError={() => setFailedImage(true)} />
        : html ? <iframe srcDoc={sandboxedDocument(html)} sandbox="allow-scripts" title="Vista previa privada" aria-hidden="true" inert tabIndex={-1} referrerPolicy="no-referrer" />
          : <p>Abre el lienzo para ver los detalles.</p>}</div></>
      : <div className={s.documentPreview} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6" /></svg><span>{preview || 'Abre el documento para ver el contenido.'}</span></div>}
    <div className={s.resultFooter}><span><small>{hasPreview ? mission.project ? 'Tu web' : 'Vista previa' : copy.document}</small><strong>{mission.goal}</strong></span><b>{copy.openCanvas} ↗</b></div>
    <button className={s.resultOverlay} onClick={() => open(mission, hasPreview ? 'web' : 'document')} aria-label={hasPreview ? 'Abrir vista previa' : 'Abrir documento'} />
  </article>
}

export function MissionBlock({ mission, last, state, actions }: { mission: Mission; last: boolean; state: ParticleZState; actions: MissionActions }) {
  const active = ['queued', 'running', 'waiting'].includes(mission.state)
  const pending = active ? mission.decisions.filter(decision => !decision.choice) : []
  const thinking = ['queued', 'running'].includes(mission.state)
  const steps = Object.values(mission.steps)
  const declined = steps.some(step => step.state === 'rejected') && !steps.some(step => step.state === 'failed')
  const messages = mission.chat.map((message, index) => index === 0 && message.role === 'user' && message.text === mission.goal ? null
    : message.role === 'user' ? <div className={s.bubble} key={'chat-' + index}>{message.text}</div>
      : <RichResponse key={'chat-' + index} text={extractHtmlDocument(message.text) ? 'He preparado una vista previa. Puedes abrirla en el lienzo.' : message.text} />)
  // Keep the approval and its draft where they were requested, not below a
  // later question and answer. Stable keys preserve the existing chat DOM.
  const resultTurn = mission.result ? mission.chat.findIndex(message => message.role === 'assistant' && message.text === mission.result) : -1
  const boundary = pending.length ? Math.min(mission.chat.length, ...pending.map(decision => decision.chatIndex ?? mission.chat.length))
    : resultTurn >= 0 ? resultTurn + 1 : mission.chat.length
  const inserts = [{ index: boundary, element: <Fragment key="mission-context">
      {thinking && <p className={s.thinking} role="status">{mission.f1?.statusPhrase ?? mission.retrying?.message ?? (mission.activity?.phase === 'verifying' ? 'Comprobando el resultado' : mission.activity?.phase === 'steps' ? 'Tu equipo está trabajando' : copy.thinking)}<span aria-hidden="true"><i /><i /><i /></span></p>}
      <details className={s.progressDetails}><summary>Ver progreso</summary><AgentsPanel mission={mission} /></details>
      <ResultCard mission={mission} open={actions.openResult} />
      <Suspense fallback={null}><DeliverableCards missionId={mission.id} revision={artifactRevision(mission.events)}
        open={ref => actions.openResult(mission, `artifact/${ref.id}`)} /></Suspense>
      {mission.browserUrl && <button className={s.browser} onClick={() => actions.openResult(mission, 'browser')}><span>{new URL(mission.browserUrl).hostname}</span><strong>Abrir navegador ↗</strong></button>}
      {pending.map(decision => {
        const { node } = approvalDetails(mission, decision)
        return <section className={s.approval} aria-label="Decisión anterior" key={decision.id}>
          <strong>{node?.title ?? decision.question ?? 'Decisión pendiente'}</strong>
          {node && <p>{node.instruction}</p>}
          <p>Esta misión anterior es de solo lectura.</p>
        </section>
      })}
      {mission.decisions.filter(decision => decision.choice).map(decision => <p className={s.receipt} key={decision.id}>{decision.choice === 'approve' ? '✓ Autorizado. Sigo con ello.' : 'De acuerdo. Ese paso no se hará.'}</p>)}
      {mission.block && <section className={s.approval}><p>{missionBlockMessage(mission.block)}</p></section>}
      {mission.state === 'failed' && !declined && <p className={s.failure}>{mission.f1?.error ?? 'No he podido terminar este encargo.'}{mission.f1?.retryable && <button disabled={actions.busy} onClick={() => actions.control(mission.id, 'retry')}>Reintentar</button>}</p>}
      {mission.state === 'cancelled' && <p className={s.receipt}>Tarea cancelada.</p>}
  </Fragment> }]
  for (const item of mission.f1?.attention ?? []) inserts.push({
    index: mission.f1?.attentionAt[item.id] ?? mission.chat.length,
    element: <ApprovalCard key={item.id} item={item} actions={actions} />,
  })
  for (const { index, element } of inserts.sort((a, b) => b.index - a.index)) messages.splice(index, 0, element)
  return <article className={s.mission} id={'mission-' + mission.id} aria-label={mission.goal}>
    <div className={s.bubble}>{mission.goal}</div>
    <div className={s.assistant}><div className={s.avatar}>{last && <ParticleOrb size={30} state={state} />}</div><div className={s.blocks}>
      {messages}
      {mission.f1?.costCents != null && <p className={s.receipt}>Coste estimado: {dollars.format(mission.f1.costCents / 100)}</p>}
      {mission.f1 && <div className={s.controls}><button onClick={() => actions.reply(mission)}>{copy.respond}</button>
        {thinking && <button disabled={actions.busy} onClick={() => actions.control(mission.id, 'pause')}>Pausar</button>}
        {mission.state === 'paused' && <button disabled={actions.busy} onClick={() => actions.control(mission.id, 'resume')}>Reanudar</button>}
        {(active || mission.state === 'paused') && <button disabled={actions.busy} onClick={() => actions.control(mission.id, 'cancel')}>{copy.cancel}</button>}</div>}
    </div></div>
  </article>
}
