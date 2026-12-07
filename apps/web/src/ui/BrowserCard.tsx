import { useBrowserFrame, type BrowserFrame } from '../brisa/use-browser-frame'
import { copy } from '../copy/es'
import s from './Thread.module.css'

const phaseCopy: Record<BrowserFrame['phase'], string> = copy.browserPhase

export function BrowserCard({ id, url, open, locked = false }: { id: string; url: string; open: () => void; locked?: boolean }) {
  const frame = useBrowserFrame(id)
  const current = frame ? frame.effect || phaseCopy[frame.phase] : copy.browserLoading
  return <section className={s.browser} aria-label={copy.browser}>
    <div className={s.url}><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 1 1 8 0v4" /></svg><b>{frame?.url ?? url}</b></div>
    {frame?.jpeg && <img src={'data:image/jpeg;base64,' + frame.jpeg} alt={frame.title ? copy.browserCapture + ': ' + frame.title : copy.browserCapture} />}
    <div className={s.browserStatus}><strong>{copy.browserActivity}</strong><span>{copy.browserNow}</span> {current}</div>
    <button className="button secondary" onClick={open}>{!locked && frame?.phase === 'agent' ? copy.browserTake : copy.browserOpen}</button>
  </section>
}
