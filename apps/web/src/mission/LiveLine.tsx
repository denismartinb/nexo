import { collapsedLine } from '../../../../packages/contracts/src/mission-display'
import { copy } from '../copy/es'
import type { Mission } from '../mission-types'
import s from './presentation.module.css'

type Line = NonNullable<NonNullable<Mission['presentation']>['line']>

export function LiveLine({ line, active }: { line: Line; active: boolean }) {
  if (!line.done && active) return <p className={s.line} role="status"><i aria-hidden="true" />{line.phrase}</p>
  if (!line.done) return <p className={s.line}>{line.phrase}</p>
  const summary = collapsedLine(line.summary ?? line.phrase, line.updatedAt - line.startedAt)
  return <details className={s.fold}>
    <summary><span aria-hidden="true">✓</span>{summary}<span className={s.chevron} aria-hidden="true">›</span></summary>
    <ol aria-label={copy.missionSteps}>{line.steps.map((step, index) => <li key={index}>
      <span aria-hidden="true">✓</span><div>{step.title}{step.sub && <small>{step.sub}</small>}</div>
    </li>)}</ol>
  </details>
}
