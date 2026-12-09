import { Fragment, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Mission } from '../mission-types'
import { RichResponse } from '../rich-response'
import { plainExcerpt, richBlocks } from '../rich-content'
import { extractHtmlDocument, sandboxedDocument } from '../web-preview'
import { artifactRevision, latestWebArtifact } from '../project-artifact'
import { copy } from '../copy/es'
import { ParticleOrb, type ParticleZState } from './ParticleZ'
import { ApprovalCard } from './ApprovalCard'
import { LegacyApprovalCard } from './LegacyApprovalCard'
import { BrowserCard } from './BrowserCard'
import { CredentialCard } from './CredentialCard'
import { InsightSummary } from './InsightSummary'
import { insightSeries } from './insight-series'
import { Poster } from './Poster'
import { canRetryMission, missionBlockMessage } from '../brisa/mission-message'
import { MissionProgress } from './MissionProgress'
import { chatProse, readReport } from '../brisa/report'
import { approvalDetails, canApproveConnectorAttention } from '../brisa/approval'
import { LiveLine } from '../mission/LiveLine'
import { PlanCard } from '../mission/PlanCard'
import { fichaTitles } from '../../../../packages/contracts/src/ficha'
import fichaStyle from '../mission/ficha.module.css'
import type { OutputAction } from '../outputs/types'
import presentationStyle from '../mission/presentation.module.css'
import s from './Thread.module.css'

export type ResultKind = 'document' | 'web' | 'browser' | 'design' | 'deck' | `artifact/${string}`
export type ConnectorDecision = { kind: 'legacy'; id: string; version: number } | { kind: 'runner'; id: string }
export type MissionActions = {
  openResult: (mission: Mission, kind: ResultKind) => void;
  resolve: (decision: Mission['decisions'][number], choice: 'approve' | 'reject') => void;
  resolveAttention: (id: string, choice: string, edit?: string, remember?: boolean) => void;
  approveConnectors?: (decisions: ConnectorDecision[]) => void;
  cancel: (id: string) => void; retry: (id: string) => void; busy: boolean;
  continueAsNew?: (id: string) => void;
  control?: (action: 'pause' | 'resume') => void;
  suggest?: (prompt: string) => void;
  editPlan?: (step?: { id: string; title: string }) => void;
  openFicha?: () => void;
  planStep?: (id: string, action: 'skip' | 'stop') => void;
  outputAction?: (missionId: string, outputId: string, action: OutputAction) => void;
  routineCard?: (id: string) => ReactNode;
}
const dollars = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD' })
const DeliverableCards = lazy(() => import('../brisa/Deliverables').then(module => ({ default: module.DeliverableCards })))
const OutputCard = lazy(() => import('../outputs/OutputCard').then(module => ({ default: module.OutputCard })))
const completedResult = (mission: Mission) => {
  const summary = mission.result
  if (!summary) return
  return mission.chat.find(message => message.role === 'assistant' &&
    (message.text === summary || (mission.runner && summary.length === 700 && message.text.startsWith(summary))))
}
export const resultText = (mission: Mission) => completedResult(mission)?.text ?? mission.result ??
  (mission.state === 'completed' ? Object.values(mission.steps).flatMap(step => step.output ? [step.output] : []).at(-1) : undefined) ?? ''
export const resultHtml = (mission: Mission) => extractHtmlDocument(resultText(mission)) ?? mission.chat.slice().reverse().flatMap(message =>
  message.role === 'assistant' ? [extractHtmlDocument(message.text)] : []).find((html): html is string => !!html)

export function ResultCard({ mission, open }: { mission: Mission; open: MissionActions['openResult'] }) {
  const html = resultHtml(mission)
  const text = resultText(mission)
  const [failedImage, setFailedImage] = useState(false)
  const preview = useMemo(() => plainExcerpt(text, 180), [text])
  const artifact = latestWebArtifact(mission.events)
  const hasPreview = !!html || !!mission.projectBuild || !!artifact
  const report = hasPreview ? undefined : readReport(text, mission.goal)
  const series = useMemo(() => hasPreview || report ? undefined : insightSeries(text), [hasPreview, report, text])
  if (richBlocks(text).some(block => block.kind === 'video')) return null
  if (!text && !hasPreview) return null
  return <article className={s.result}>
    {hasPreview ? <><div className={s.url}><span aria-hidden="true" />Vista previa · privada</div><div className={s.thumbnail}>
      {artifact ? <p>{artifact.artifact.title} · v{artifact.artifact.version}</p>
        : mission.projectBuild && !failedImage ? <img src={`/v1/projects/${mission.id}/screenshot?digest=${mission.projectBuild.digest}`} alt="Vista previa real de tu web" onError={() => setFailedImage(true)} />
        : html ? <iframe srcDoc={sandboxedDocument(html)} sandbox="allow-scripts" title="Vista previa privada" aria-hidden="true" inert tabIndex={-1} referrerPolicy="no-referrer" />
          : <p>Abre el resultado para ver los detalles.</p>}</div></>
      : report ? <p className={s.documentPreview}>{plainExcerpt(report.description || report.summary, 180)}</p>
        : series ? <InsightSummary series={series} />
        : <div className={s.documentPreview} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6" /></svg><span>{preview || 'Abre el documento para ver el contenido.'}</span></div>}
    <div className={s.resultFooter}><span><small>{hasPreview ? mission.project ? 'Tu web' : 'Vista previa' : report ? report.graph ? 'Gráfico' : 'Informe' : copy.document}</small><strong>{report?.title ?? mission.goal}</strong></span><b>{hasPreview ? 'Abrir web' : report?.action ?? copy.openCanvas} ↗</b></div>
    <button className={s.resultOverlay} onClick={() => open(mission, hasPreview ? 'web' : 'document')} aria-label={hasPreview ? 'Abrir vista previa' : report?.action ?? 'Abrir documento'} />
  </article>
}

export function MissionBlock({ mission, last, state, actions }: { mission: Mission; last: boolean; state: ParticleZState; actions: MissionActions }) {
  const active = ['queued', 'running', 'waiting'].includes(mission.state)
  const pending = active ? mission.decisions.filter(decision => !decision.choice) : []
  const connectorDecisions: ConnectorDecision[] = mission.readOnly ? [] : [
    ...pending.filter(decision => {
      const details = approvalDetails(mission, decision)
      return details.isConnector && details.canApprove
    }).map(({ id, version }) => ({ kind: 'legacy' as const, id, version })),
    ...(mission.f1?.attention ?? []).filter(canApproveConnectorAttention).map(({ id }) => ({ kind: 'runner' as const, id })),
  ]
  const thinking = ['queued', 'running'].includes(mission.state)
  const presentation = mission.presentation
  // Prueba en dev19 (9-dic): mientras el Runner arranca (hasta 90 s si hay que crear un nodo) se dice qué pasa y cuánto lleva.
  const starting = mission.state === 'queued' && !!mission.runner
  const waited = useElapsed(starting ? mission.createdAt : undefined)
  const activity = starting ? (waited >= 15 ? copy.startingSlow(waited) : copy.startingActivity) : mission.f1?.doing && !mission.retrying ? mission.f1.doing : mission.retrying || mission.activity?.phase === 'steps' ? copy.workingActivity
    : mission.activity?.phase === 'verifying' ? copy.checkingActivity : mission.f1?.doing ?? mission.f1?.statusPhrase ?? copy.thinking
  const steps = Object.values(mission.steps)
  const declined = steps.some(step => step.state === 'rejected') && !steps.some(step => step.state === 'failed')
  const cancel = !mission.readOnly && (active || mission.state === 'paused') ? () => actions.cancel(mission.id) : undefined
  const [progressOpen, setProgressOpen] = useState(false)
  const progress = mission.state === 'completed' ? 'He terminado de preparar el resultado.'
    : mission.state === 'failed' ? 'No he podido completar el encargo.'
      : mission.state === 'cancelled' ? 'El encargo se ha cancelado.'
        : mission.state === 'paused' ? 'El encargo está en pausa.'
          : mission.state === 'waiting' ? 'Necesito tu respuesta antes de continuar.' : activity
  const needsDocument = mission.needsDocument || mission.f1?.needsDocument
  const finished = mission.state === 'completed' && !needsDocument
  const latestCompletion = mission.events.slice().reverse().find(event => 'type' in event && event.type === 'mission.completed')
  const finalIds = latestCompletion && 'artifactIds' in latestCompletion ? latestCompletion.artifactIds : []
  const latestUser = mission.chat.reduce((last, message, index) => message.role === 'user' ? index : last, -1)
  const result = completedResult(mission)
  const resultTurn = result ? mission.chat.indexOf(result) : -1
  const messages = mission.chat.map((message, index) => {
    if (message.role === 'user') return index === 0 && message.text === mission.goal ? null
      : <div className={s.bubble} key={'chat-' + index}>{message.text}</div>
    if (extractHtmlDocument(message.text) || (!finished && index > latestUser && /!\[[^\]]*\]\(/.test(message.text))) return null
    if (finished && index === resultTurn && mission.video) return null
    const report = readReport(message.text, mission.goal)
    if (report && (resultTurn < 0 || index < resultTurn) &&
        !mission.chat.slice(1, index).some(turn => turn.role === 'user')) return null
    return <RichResponse key={'chat-' + index} missionId={mission.id}
      text={report && index === resultTurn ? report.description ?? report.summary : chatProse(message.text)} />
  })
  // Keep the approval and its draft where they were requested, not below a
  // later question and answer. Stable keys preserve the existing chat DOM.
  const boundary = pending.length ? Math.min(mission.chat.length, ...pending.map(decision => decision.chatIndex ?? mission.chat.length))
    : resultTurn >= 0 ? resultTurn + 1 : mission.chat.length
  const inserts = [{ index: boundary, element: <Fragment key="mission-context">
      {thinking && (!presentation || presentation.display !== 'line') && <p className={s.thinking} role="status">{activity}<span aria-hidden="true"><i /><i /><i /></span></p>}
      {needsDocument && !mission.readOnly && <section className={s.approval} aria-label="Documento pendiente">
        <button disabled={actions.busy} onClick={() => document.getElementById('chat-attachments')?.click()}>Adjuntar</button>
      </section>}
      {!mission.threadPlan && (!presentation || presentation.display === 'plan' || presentation.display === 'ficha') &&
        <MissionProgress mission={mission} description={progress} cancel={cancel} busy={actions.busy} onToggle={setProgressOpen} />}
      {mission.design && finished ? <article className={`${s.result} ${s.designResult}`}>
        {mission.designVersion && <div className={s.designThumb}><Poster design={mission.designVersion} /></div>}
        <div className={s.resultFooter}><span><small>Diseño</small><strong>{mission.designVersion?.title ? 'Cartel · ' + mission.designVersion.title : mission.goal}</strong>
          <small className={s.designHint}>Toca para abrir el lienzo</small>
          <small className={s.designDesktopHint}>Lienzo · 5 capas · edítalo como en Figma</small></span><b>Abrir lienzo</b></div>
        <button className={s.resultOverlay} onClick={() => actions.openResult(mission, 'design')} aria-label="Abrir lienzo de diseño" />
      </article> : finished && (mission.video ? <RichResponse missionId={mission.id}
        text={`![Vídeo generado](/v1/missions/${mission.id}/videos/${mission.video.sha256})`} />
      : mission.deck ? <article className={s.result}>
        <div className={s.resultFooter}><span><small>Presentación · {mission.deck.slides.length} diapositivas</small><strong>{mission.deck.title}</strong></span><b>Abrir presentación ↗</b></div>
        <button className={s.resultOverlay} onClick={() => actions.openResult(mission, 'deck')} aria-label="Abrir presentación" />
      </article> : finalIds.length ? <Suspense fallback={null}><DeliverableCards missionId={mission.id} revision={artifactRevision(mission.events)} finalIds={finalIds}
        open={ref => actions.openResult(mission, `artifact/${ref.id}`)} /></Suspense> :
          (presentation?.display !== 'answer' || resultTurn < 0 || !!readReport(resultText(mission), mission.goal)) &&
            <ResultCard mission={mission} open={actions.openResult} />)}
      {mission.browserUrl && <BrowserCard id={mission.id} url={mission.browserUrl} active={active && !mission.readOnly} legacy={!mission.f1}
        open={() => actions.openResult(mission, 'browser')} />}
      {pending.map(decision => mission.readOnly ? <section className={s.approval} key={decision.id}><p>Esta misión anterior es de solo lectura.</p></section>
        : <LegacyApprovalCard key={decision.id} mission={mission} decision={decision} actions={actions} />)}
      {!pending.length && mission.decisions.filter(decision => decision.choice).map(decision => {
        const title = mission.plan.find(plan => plan.version === decision.version)?.nodes.find(node => node.id === decision.stepId)?.title
        return title && <p className={s.receipt} key={decision.id}>{decision.choice === 'approve'
          ? '✓ Aprobación registrada: ' + title + '.' : 'No se hará: ' + title + '.'}</p>
      })}
      {mission.block && <section className={s.approval}><p>{missionBlockMessage(mission.block)}</p>{canRetryMission(mission) && <button disabled={actions.busy} onClick={() => actions.retry(mission.id)}>Continuar encargo</button>}</section>}
      {mission.state === 'failed' && !declined && !mission.block && <p className={s.failure}>{mission.f1?.error ?? 'No pude completar este encargo.'}{canRetryMission(mission) && <button disabled={actions.busy} onClick={() => actions.retry(mission.id)}>Intentar de nuevo</button>}</p>}
      {mission.state === 'cancelled' && <p className={s.receipt}>Tarea cancelada.</p>}
  </Fragment> }]
  const proposal = mission.f1?.attention.find(item => item.id.startsWith('plan-start-' + mission.id + '-'))
  const ficha = mission.ficha
  const fichaApproval = mission.f1?.attention.find(item => item.id.startsWith('ficha-start-' + mission.id + '-'))
  if (ficha) inserts.push({ index: presentation?.index ?? 1, element: <section className={fichaStyle.section} key="ficha-proposal" aria-label={fichaTitles[ficha.template]}>
    <header><h3>{fichaTitles[ficha.template]}</h3></header>
    {ficha.status === 'proposed' ? <>
      {/* Prueba en dev19 (9-dic): las partes parecían botones y los datos iban en una línea. Ahora texto y lista. */}
      <p className={fichaStyle.proposalTitle}>{ficha.title}</p>
      {ficha.facts.length > 0 && <ul className={fichaStyle.facts}>{ficha.facts.map(fact => <li key={fact}>{fact}</li>)}</ul>}
      <p className={fichaStyle.parts}>Voy a preparar: {ficha.sections.map(section => section.title).join(', ')}.</p>
      {!mission.readOnly && <div className={fichaStyle.chips}>
        <button className="button secondary" disabled={actions.busy} onClick={() => actions.editPlan?.()}>Cambiar algo</button>
        <button className="button primary" disabled={actions.busy || !fichaApproval} onClick={() => fichaApproval && actions.resolveAttention(fichaApproval.id, 'start')}>Empezar</button>
      </div>}
    </> : <button className="button secondary" onClick={actions.openFicha}>Ver ficha ›</button>}
  </section> })
  if (mission.threadPlan) inserts.push({ index: mission.threadPlan.index, element: <Fragment key="thread-plan">
    <PlanCard plan={mission.threadPlan} proposal={proposal} actions={actions} readOnly={mission.readOnly ||
      !['running', 'queued', 'waiting'].includes(mission.state)} />
  </Fragment> })
  if (presentation?.display === 'line' && presentation.line) inserts.push({
    index: presentation.line.index,
    element: <Fragment key="live-line"><LiveLine line={presentation.line} active={thinking} /></Fragment>,
  })
  for (const { item, index } of [...(mission.outputs ?? [])].reverse()) inserts.push({
    index,
    element: <Suspense key={item.id} fallback={<p className={presentationStyle.outputPending} role="status">Preparando la tarjeta…</p>}>
      <OutputCard output={item} onAction={mission.readOnly || actions.busy || !actions.outputAction ? undefined
        : action => actions.outputAction?.(mission.id, item.id, action)} />
    </Suspense>,
  })
  for (const { routineId, index } of mission.routineCards ?? []) inserts.push({
    index, element: <Fragment key={routineId}>{actions.routineCard?.(routineId)}</Fragment>,
  })
  for (const item of mission.f1?.attention ?? []) {
    if (ficha?.status === 'proposed' && item.id === fichaApproval?.id) continue
    if (mission.threadPlan?.status === 'proposed' && item.id === proposal?.id) continue
    if (mission.browserUrl && item.kind === 'approval' && item.action?.verb === 'submit') continue
    inserts.push({
      index: mission.f1?.attentionAt[item.id] ?? mission.chat.length,
      element: item.kind === 'credential' ? <CredentialCard key={item.id} item={item} />
        : <ApprovalCard key={item.id} item={item} actions={actions} readOnly={mission.readOnly} />,
    })
  }
  for (const { index, element } of inserts.sort((a, b) => b.index - a.index)) messages.splice(index, 0, element)
  return <article className={mission.design ? `${s.mission} ${s.designMission}` : s.mission} id={'mission-' + mission.id} aria-label={mission.goal}>
    <div className={s.bubble}>{mission.goal}</div>
    <div className={s.assistant}><div className={s.avatar}>{last && <ParticleOrb size={30} state={state} />}</div><div className={s.blocks}>
      {messages}
      {connectorDecisions.length > 1 && actions.approveConnectors &&
        <button type="button" className="button secondary" disabled={actions.busy}
          onClick={() => actions.approveConnectors?.(connectorDecisions)}>Aprobar todo ({connectorDecisions.length})</button>}
      {finished && actions.busy && latestUser === mission.chat.length - 1 && <p className={s.thinking} role="status">Respondiendo…<span aria-hidden="true"><i /><i /><i /></span></p>}
      {finished && presentation?.suggestions && !mission.readOnly && actions.suggest &&
        <div className={presentationStyle.suggestions}>{presentation.suggestions.map(item =>
          <button className="button secondary" key={item.prompt} disabled={actions.busy} onClick={() => actions.suggest?.(item.prompt)}>{item.label}</button>)}</div>}
      {mission.f1?.costCents != null && <p className={s.receipt}>Coste estimado: {dollars.format(mission.f1.costCents / 100)}</p>}
      {!mission.readOnly && <div className={s.controls}>
        {actions.control && (thinking || mission.state === 'paused') && <button disabled={actions.busy}
          onClick={() => actions.control?.(mission.state === 'paused' ? 'resume' : 'pause')}>{mission.state === 'paused' ? 'Reanudar' : 'Pausar'}{!mission.f1 && ' misión'}</button>}
        {cancel && (mission.design || !progressOpen) && <button disabled={actions.busy} onClick={cancel}>{copy.cancel}</button>}</div>}
      {mission.readOnly && mission.continueAsNew && actions.continueAsNew && <section className={s.approval} aria-label="Misión anterior">
        <p>Esta misión es del motor anterior y ya no admite cambios. Puedes seguirla en una misión nueva, que parte de lo que ya se hizo.</p>
        <button className="button primary" disabled={actions.busy} onClick={() => actions.continueAsNew?.(mission.id)}>Continuar como misión nueva</button>
      </section>}
    </div></div>
  </article>
}

/** Segundos desde `since` (ms), refrescados cada segundo mientras haya `since`. */
function useElapsed(since: number | undefined) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (since === undefined) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [since])
  return since === undefined ? 0 : Math.max(0, Math.floor((now - since) / 1000))
}
