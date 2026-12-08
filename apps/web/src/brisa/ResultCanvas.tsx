import { lazy, Suspense } from 'react'
import { post, request } from '../client'
import type { Mission } from '../mission-types'
import { artifactRevision, latestWebArtifact } from '../project-artifact'
import { RichResponse } from '../rich-response'
import { resultHtml, resultText, type ResultKind } from '../ui/MissionBlock'
import { Deck } from './Deck'
import { DeliverableCanvas } from './Deliverables'
import { chatProse, readReport } from './report'

const WebPreview = lazy(() => import('../web-preview-view').then(module => ({ default: module.HtmlPreview })))
const Project = lazy(() => import('../live-project').then(module => ({ default: module.LiveProject })))
const VersionedProject = lazy(() => import('../versioned-project').then(module => ({ default: module.VersionedProject })))
const Browser = lazy(() => import('../live-browser').then(module => ({ default: module.LiveBrowser })))
const Versions = lazy(() => import('../live-canvas').then(module => ({ default: module.LiveCanvas })))
const Design = lazy(() => import('../ui/DesignEditor').then(module => ({ default: module.DesignEditor })))
const RichTable = lazy(() => import('../rich-table').then(module => ({ default: module.RichTable })))

export function ResultCanvas({ mission, kind }: { mission: Mission; kind: ResultKind }) {
  if (kind === 'deck' && mission.deck) return <Deck key={mission.id} value={mission.deck} />
  if (kind.startsWith('artifact/')) {
    const id = kind.slice(9)
    return <DeliverableCanvas key={mission.id + '/' + id} missionId={mission.id} id={id} revision={artifactRevision(mission.events, id)} />
  }
  const raw = resultText(mission)
  const text = raw ? chatProse(raw) : ''
  const report = readReport(text, mission.goal)
  const full = mission.chat.find(message => message.text === raw && message.outputRef)?.outputRef ??
    Object.values(mission.steps).find(step => step.output === raw && step.outputRef)?.outputRef
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = 'nexo-' + mission.id.slice(0, 8) + '.md'; anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const html = resultHtml(mission)
  const artifact = latestWebArtifact(mission.events)
  return <Suspense fallback={<p role="status">Abriendo el lienzo…</p>}>
    {kind === 'browser' ? <Browser id={mission.id} post={post} active={mission.state === 'running' || mission.state === 'waiting'} />
      : kind === 'design' ? <Design mission={mission} />
      : kind === 'web' && artifact ? <VersionedProject key={artifact.artifact.id} id={artifact.artifact.id} updated={artifact.seq} />
      : kind === 'web' && mission.projectBuild ? <Project id={mission.id} digest={mission.projectBuild.digest} updated={mission.events.length} request={request} />
        : kind === 'web' && html ? <div className="stack"><WebPreview html={html} src={`/v1/missions/${mission.id}/preview`} /><Versions id={mission.id} request={request} post={post} completed={mission.state === 'completed'} /></div>
          : report ? <div className="nx-generated nx-document">
            {full && <a className="button" href={`/v1/missions/${mission.id}/outputs/${full.sha256}`} download>Descargar completo</a>}
            {report.citedRows ? <>
              <RichResponse text={report.description ?? report.summary} missionId={mission.id} />
              <RichTable headings={report.table.headings} rows={report.table.rows} reportView="table" />
            </> : <RichResponse text={text.replace(/^(<!-- nexo:chart -->\s*)?#{1,6}\s+[^\r\n]+\r?\n/, '')} interactive missionId={mission.id} reportView={report.graph ? 'chart' : 'table'} />}
          </div>
          : <div className="stack"><div className="inline">{full ? <a className="button" href={`/v1/missions/${mission.id}/outputs/${full.sha256}`} download>Descargar completo</a>
            : <button className="button" onClick={download}>Descargar documento</button>}</div><div className="nx-generated nx-document"><RichResponse text={text} interactive missionId={mission.id} /></div></div>}
  </Suspense>
}
