import { parseRoutineDisplay, type RoutineDisplay, type RoutineDisplayResult } from '@nexo/contracts'
import { Availability } from './Availability'
import { Bars } from './Bars'
import { Bullets } from './Bullets'
import { Diff } from './Diff'
import { List } from './List'
import { Mail } from './Mail'
import { Progress } from './Progress'
import { Ring } from './Ring'
import { Route } from './Route'
import { Score } from './Score'
import { Sparkline } from './Sparkline'
import { Stack } from './Stack'
import { Status } from './Status'
import { Threshold } from './Threshold'
import { Tracking } from './Tracking'
import s from './cards.module.css'

function Body({ result }: { result: RoutineDisplayResult }) {
  switch (result.display) {
    case 'availability': return <Availability data={result.data} />
    case 'bars': return <Bars data={result.data} />
    case 'bullets': return <Bullets data={result.data} />
    case 'diff': return <Diff data={result.data} />
    case 'list': return <List data={result.data} />
    case 'mail': return <Mail data={result.data} />
    case 'progress': return <Progress data={result.data} />
    case 'ring': return <Ring data={result.data} />
    case 'route': return <Route data={result.data} />
    case 'score': return <Score data={result.data} />
    case 'sparkline': return <Sparkline data={result.data} />
    case 'stack': return <Stack data={result.data} />
    case 'status': return <Status data={result.data} />
    case 'threshold': return <Threshold data={result.data} />
    case 'tracking': return <Tracking data={result.data} />
  }
}

export function RoutineResult({ display, result, fallback }: {
  display?: RoutineDisplay; result?: RoutineDisplayResult; fallback?: string
}) {
  const parsed = display && result?.display === display ? parseRoutineDisplay(display, result.data) : undefined
  return parsed ? <div className={s.body}><Body result={parsed} /></div> : fallback ? <p>{fallback}</p> : null
}
