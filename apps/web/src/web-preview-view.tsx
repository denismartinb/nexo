import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { sandboxedDocument } from './web-preview'
import { copy } from './copy/es'
import s from './WebPreview.module.css'

export function HtmlPreview({ html, src, title = 'Vista previa web' }: { html: string; src?: string; title?: string }) {
  const [tab, setTab] = useState<'preview' | 'code'>('preview')
  const [fullscreen, setFullscreen] = useState(false)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const srcDoc = sandboxedDocument(html)
  const frameRevision = src ? html : undefined
  useEffect(() => {
    if (fullscreen && !dialog.current?.open) dialog.current?.showModal()
    else if (!fullscreen && dialog.current?.open) dialog.current.close()
  }, [fullscreen])
  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'ArrowRight'
      ? tab === 'preview' ? 'code' : 'preview'
      : tab === 'preview' ? 'code' : 'preview'
    setTab(next)
    window.document.getElementById(`${id}-tab-${next}`)?.focus()
  }
  return <section className={`nx-web-preview ${s.root}`} aria-label={title}>
    <div className={`nx-preview-toolbar ${s.toolbar}`}>
      <div className={`nx-preview-tabs ${s.tabs}`} role="tablist" aria-label="Vista del entregable" onKeyDown={moveTab}>
        <button type="button" id={`${id}-tab-preview`} role="tab" aria-controls={`${id}-panel-preview`} aria-selected={tab === 'preview'} tabIndex={tab === 'preview' ? 0 : -1} onClick={() => setTab('preview')}>Vista previa</button>
        <button type="button" id={`${id}-tab-code`} role="tab" aria-controls={`${id}-panel-code`} aria-selected={tab === 'code'} tabIndex={tab === 'code' ? 0 : -1} onClick={() => setTab('code')}>Código</button>
      </div>
      <button type="button" className="button secondary nx-fullscreen" onClick={() => setFullscreen(true)}>Abrir en pantalla completa</button>
    </div>
    {tab === 'preview'
      ? <div id={`${id}-panel-preview`} role="tabpanel" aria-labelledby={`${id}-tab-preview`} tabIndex={0}>
        <div className={s.views} role="group" aria-label={copy.webViewport}>
          <button className="button" type="button" aria-pressed={viewport === 'desktop'} onClick={() => setViewport('desktop')}>{copy.webDesktop}</button>
          <button className="button" type="button" aria-pressed={viewport === 'mobile'} onClick={() => setViewport('mobile')}>{copy.webMobile}</button>
        </div>
        <iframe key={frameRevision} className={`nx-web-frame ${s.frame} ${s.preview} ${viewport === 'mobile' ? s.mobile : ''}`} style={{ colorScheme: 'light' }} title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" src={src} srcDoc={src ? undefined : srcDoc} />
      </div>
      : <pre id={`${id}-panel-code`} className={`nx-web-code ${s.code}`} role="tabpanel" aria-labelledby={`${id}-tab-code`} tabIndex={0}><code>{html}</code></pre>}
    {createPortal(<dialog ref={dialog} className={`nx-preview-overlay ${s.overlay}`} aria-label={title} onClose={() => setFullscreen(false)}>
      <header className={s.header}><strong>{title}</strong><button type="button" autoFocus className="button secondary" onClick={() => setFullscreen(false)}>Cerrar vista previa</button></header>
      {fullscreen && <iframe key={frameRevision} className={`nx-web-frame ${s.frame}`} style={{ colorScheme: 'light' }} title={title + ' a pantalla completa'} sandbox="allow-scripts" referrerPolicy="no-referrer" src={src} srcDoc={src ? undefined : srcDoc} />}
    </dialog>,document.body)}
  </section>
}
