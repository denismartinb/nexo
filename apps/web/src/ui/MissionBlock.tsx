import { Fragment, useMemo, useState } from 'react'
import type { Mission, ModelCatalog } from '../mission-types'
import { activeNodes } from '../mission-utils'
import { RichResponse } from '../rich-response'
import { richBlocks } from '../rich-content'
import { extractHtmlDocument, sandboxedDocument } from '../web-preview'
import { copy } from '../copy/es'
import { ParticleOrb, type ParticleZState } from './ParticleZ'
import { ApprovalCard } from './ApprovalCard'
import { BrowserCard } from './BrowserCard'
import { InsightSummary } from './InsightSummary'
import { insightSeries } from './insight-series'
import { Poster } from './Poster'
import { missionBlockMessage } from '../brisa/mission-message'
import { chatProse, readReport } from '../brisa/report'
import s from './Thread.module.css'

export type ResultKind = 'document' | 'web' | 'browser' | 'design'
export type MissionActions = {
  openResult: (mission: Mission, kind: ResultKind) => void;
  resolve: (decision: Mission['decisions'][number], choice: 'approve' | 'reject') => void;
  cancel: (id: string) => void; retry: (id: string) => void; busy: boolean;
  control?: (action: 'pause' | 'resume') => void;
}
export const resultText = (mission: Mission) => mission.chat.filter(message => message.role === 'assistant' && readReport(message.text, mission.goal)).at(-1)?.text
  ?? mission.result ?? Object.values(mission.steps).flatMap(step => step.output ? [step.output] : []).at(-1) ?? ''
export const resultHtml = (mission: Mission) => extractHtmlDocument(resultText(mission)) ?? mission.chat.slice().reverse().flatMap(message =>
  message.role === 'assistant' ? [extractHtmlDocument(message.text)] : []).find((html): html is string => !!html)

export function AgentsPanel({ mission }: { mission: Mission }) {
  const nodes = activeNodes(mission)
  if (!nodes.length) return null
  const done = nodes.filter(node => mission.steps[node.id]?.state === 'done').length
  const percent = Math.round(done / nodes.length * 100)
  return <section className={mission.design ? `${s.agents} ${s.designAgents}` : s.agents} aria-label={copy.agents}><header><span>{mission.design ? 'Subagentes en paralelo' : copy.agents}</span><strong>{percent}%</strong></header>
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
  const preview = useMemo(() => richBlocks(chatProse(text.slice(0, 3000))).flatMap(block => block.kind === 'heading' || block.kind === 'paragraph' ? [block.text] : block.kind === 'list' ? block.items : [])
    .join(' ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|`/g, '').slice(0, 180), [text])
  const hasPreview = !!html || !!mission.projectBuild
  const report = useMemo(() => hasPreview ? undefined : readReport(text, mission.goal), [hasPreview, text, mission.goal])
  const series = useMemo(() => hasPreview || report ? undefined : insightSeries(text), [hasPreview, report, text])
  if (!text && !hasPreview) return null
  const action = report?.action ?? (hasPreview ? 'Abrir web' : copy.openCanvas)
  return <article className={s.result}>
    {hasPreview ? <><div className={s.url}><span aria-hidden="true" />Vista previa · privada</div><div className={s.thumbnail}>
      {mission.projectBuild && !failedImage ? <img src={`/v1/projects/${mission.id}/screenshot?digest=${mission.projectBuild.digest}`} alt="Vista previa real de tu web" onError={() => setFailedImage(true)} />
        : html ? <iframe srcDoc={sandboxedDocument(html)} sandbox="allow-scripts" title="Vista previa privada" aria-hidden="true" inert tabIndex={-1} referrerPolicy="no-referrer" />
          : <p>Abre el resultado para ver los detalles.</p>}</div></>
      : report ? <div className={s.reportPreview}><table><thead><tr>{report.table.headings.map((heading, index) => <th key={index} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{report.table.rows.slice(0, 2).map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody></table></div>
        : series ? <InsightSummary series={series} />
          : <div className={s.documentPreview} aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6" /></svg><span>{preview || 'Abre el documento para ver el contenido.'}</span></div>}
    <div className={s.resultFooter}><span><small>{report ? report.graph ? 'Gráfico' : 'Informe' : hasPreview ? mission.project ? 'Tu web' : 'Vista previa' : copy.document}</small><strong>{report?.title ?? mission.goal}</strong></span><b>{action} ↗</b></div>
    <button className={s.resultOverlay} onClick={() => open(mission, hasPreview ? 'web' : 'document')} aria-label={report || hasPreview ? action : 'Abrir documento'} />
  </article>
}

export function MissionBlock({ mission, models, last, state, actions }: { mission: Mission; models?: ModelCatalog; last: boolean; state: ParticleZState; actions: MissionActions }) {
  const active = ['queued', 'running', 'waiting'].includes(mission.state)
  const pending = active ? mission.decisions.filter(decision => !decision.choice) : []
  const thinking = ['queued', 'running'].includes(mission.state)
  const used = mission.events.filter(event => event.type === 'model.used' || event.type === 'step.model').at(-1)
  const modelId = used?.type === 'step.model'
    ? (used.detail === 'build: Gemini 2.5 Pro' ? 'gemini-2.5-pro' : 'claude')
    : used?.detail ?? mission.model
  const modelName = modelId === 'claude' ? 'Suscripción Claude' : models?.models.find(model => model.id === modelId)?.label ?? modelId
  const activity = mission.retrying || mission.activity?.phase === 'steps' ? copy.workingActivity
    : mission.activity?.phase === 'verifying' ? copy.checkingActivity : copy.thinking
  const steps = Object.values(mission.steps)
  const declined = steps.some(step => step.state === 'rejected') && !steps.some(step => step.state === 'failed')
  const nodes = activeNodes(mission)
  const done = nodes.filter(node => mission.steps[node.id]?.state === 'done').length
  const percent = nodes.length ? Math.round(done / nodes.length * 100) : 0
  const progress = mission.state === 'completed' ? 'He terminado de preparar el resultado.'
    : mission.state === 'failed' ? 'No he podido completar el encargo.'
      : mission.state === 'cancelled' ? 'El encargo se ha cancelado.'
        : mission.state === 'paused' ? 'El encargo está en pausa.'
          : pending.length ? 'Necesito tu respuesta antes de continuar.'
            : mission.block ? 'El encargo está en pausa. Puedes volver a intentarlo.'
              : mission.activity?.phase === 'verifying' ? 'Estoy comprobando el resultado.'
                : nodes.length ? 'Estoy preparando el resultado.' : 'Estoy entendiendo lo que necesitas.'
  const messages = mission.chat.map((message, index) => index === 0 && message.role === 'user' && message.text === mission.goal ? null
    : message.role === 'user' ? <div className={s.bubble} key={'chat-' + index}>{message.text}</div>
      : <RichResponse key={'chat-' + index} text={extractHtmlDocument(message.text) ? 'He preparado una vista previa. Puedes abrirla desde aquí.'
        : readReport(message.text, mission.goal)?.summary ?? chatProse(message.text)} />)
  // Keep the approval and its draft where they were requested, not below a
  // later question and answer. Stable keys preserve the existing chat DOM.
  const resultTurn = mission.result ? mission.chat.findIndex(message => message.role === 'assistant' && message.text === mission.result) : -1
  const boundary = pending.length ? Math.min(mission.chat.length, ...pending.map(decision => decision.chatIndex ?? mission.chat.length))
    : resultTurn >= 0 ? resultTurn + 1 : mission.chat.length
  messages.splice(boundary, 0, <Fragment key="mission-context">
      {thinking && <p className={s.thinking} role="status">{activity}<span aria-hidden="true"><i /><i /><i /></span></p>}
      {mission.design && <AgentsPanel mission={mission} />}
      {(!mission.design || modelName) && <details className={s.progressDetails}><summary>Ver progreso</summary>
        {modelName && <p>{mission.state === 'queued' && !used ? 'Modelo seleccionado' : 'Modelo'}: {modelName}</p>}
        <p>{progress}</p>
        {!!nodes.length && <div><progress aria-label="Progreso de la tarea" max={100} value={percent} /> <span>{percent}%</span></div>}</details>}
      {mission.design && mission.state === 'completed' ? <article className={`${s.result} ${s.designResult}`}>
        {mission.designVersion && <div className={s.designThumb}><Poster design={mission.designVersion} /></div>}
        <div className={s.resultFooter}><span><small>Diseño</small><strong>{mission.designVersion?.title ? 'Cartel · ' + mission.designVersion.title : mission.goal}</strong>
          <small className={s.designHint}>Toca para abrir el diseño</small>
          <small className={s.designDesktopHint}>Diseño · 5 capas · edítalo como en Figma</small></span><b>Ver diseño</b></div>
        <button className={s.resultOverlay} onClick={() => actions.openResult(mission, 'design')} aria-label="Ver diseño" />
      </article> : <ResultCard mission={mission} open={actions.openResult} />}
      {mission.browserUrl && <BrowserCard id={mission.id} url={mission.browserUrl} locked={mission.block?.kind === 'browser-login'} open={() => actions.openResult(mission, 'browser')} />}
      {pending.map(decision => decision.question
        ? <section key={decision.id} className={s.approval}><p>{decision.question}</p><small>Responde en el chat para continuar.</small></section>
        : <ApprovalCard key={decision.id} mission={mission} decision={decision} actions={actions} />)}
      {mission.decisions.filter(decision => decision.choice && decision.choice !== 'answer').map(decision => <p className={s.receipt} key={decision.id}>{decision.choice === 'approve' ? '✓ Aprobación registrada.' : 'De acuerdo. Ese paso no se hará.'}</p>)}
      {mission.block?.kind === 'browser-login' ? <section className={s.approval} aria-label="Acceso al sitio">
        <strong>Necesito tus credenciales para continuar</strong>
        <p>El acceso seguro aún no está disponible. No escribas tu contraseña ni tus códigos en el chat.</p>
      </section> : mission.block && <section className={s.approval}><p>{missionBlockMessage(mission.block)}</p><button disabled={actions.busy} onClick={() => actions.retry(mission.id)}>Reintentar</button></section>}
      {mission.state === 'failed' && !declined && <p className={s.failure}>No he podido terminar este encargo.<button disabled={actions.busy} onClick={() => actions.retry(mission.id)}>Reintentar</button></p>}
      {mission.state === 'cancelled' && <p className={s.receipt}>Tarea cancelada.</p>}
  </Fragment>)
  return <article className={mission.design ? `${s.mission} ${s.designMission}` : s.mission} id={'mission-' + mission.id} aria-label={mission.goal}>
    <div className={s.bubble}>{mission.goal}</div>
    <div className={s.assistant}><div className={s.avatar}>{last && <ParticleOrb size={30} state={state} />}</div><div className={s.blocks}>
      {messages}
      {!mission.readOnly && <div className={s.controls}>
        {actions.control && (active || mission.state === 'paused') && <button disabled={actions.busy}
          onClick={() => actions.control?.(mission.state === 'paused' ? 'resume' : 'pause')}>{mission.state === 'paused' ? 'Reanudar misión' : 'Pausar misión'}</button>}
        {(active || mission.state === 'paused') && <button disabled={actions.busy} onClick={() => actions.cancel(mission.id)}>{copy.cancel}</button>}</div>}
    </div></div>
  </article>
}
