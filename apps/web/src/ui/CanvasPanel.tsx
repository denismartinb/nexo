import { createContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { copy } from '../copy/es'
import s from './CanvasPanel.module.css'

export const CanvasToolbar = createContext<HTMLDivElement | null>(null)

export function CanvasPanel({ title, anchor, close, children, design }: {
  title: string; anchor: RefObject<HTMLDivElement | null>; close: () => void; children: ReactNode; design?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const previous = useRef(document.activeElement as HTMLElement | null)
  const closeRef = useRef(close); closeRef.current = close
  const [rect, setRect] = useState<DOMRect>()
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const [modal, setModal] = useState(() => matchMedia('(max-width:1099px)').matches)
  const [closing, setClosing] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)
  function beginClose() {
    if (closing) return
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) { closeRef.current(); return }
    setClosing(true)
    closeTimer.current = window.setTimeout(() => closeRef.current(), 300)
  }
  const beginRef = useRef(beginClose); beginRef.current = beginClose
  useLayoutEffect(() => {
    const measure = () => {
      setModal(matchMedia('(max-width:1099px)').matches)
      if (anchor.current) setRect(anchor.current.getBoundingClientRect())
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (anchor.current) observer.observe(anchor.current)
    window.addEventListener('resize', measure)
    if (matchMedia('(max-width:1099px)').matches || !(document.activeElement instanceof HTMLTextAreaElement)) heading.current?.focus()
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [anchor])
  useEffect(() => {
    const background = document.querySelector<HTMLElement>('[data-brisa-main]')
    if (modal) background?.setAttribute('inert', '')
    const key = (event: KeyboardEvent) => {
      if (event.isComposing) return
      if (document.querySelector('dialog[open]')) return
      if (event.key === 'Escape') { event.preventDefault(); beginRef.current() }
      if (modal && event.key === 'Tab') {
        const elements = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not([disabled]),summary,a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]') ?? [])
          .filter(element => element.getClientRects().length && !element.closest('[hidden], [inert]'))
        const first = elements[0], last = elements.at(-1)
        if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', key)
    return () => { background?.removeAttribute('inert'); window.removeEventListener('keydown', key) }
  }, [modal])
  useEffect(() => () => {
    clearTimeout(closeTimer.current)
    const target = previous.current
    if (target?.isConnected) target.focus({ preventScroll: true })
    else Array.from(document.querySelectorAll<HTMLElement>('[aria-label$="Cuenta y ajustes"],[title="Cuenta y ajustes"],#chat-goal')).find(element => element.getClientRects().length)?.focus({ preventScroll: true })
  }, [])
  return createPortal(<div className={s.layer}>{modal && <div className={`${s.backdrop} ${design ? s.designBackdrop : ''}`} onClick={beginClose} aria-hidden="true" />}
    <div ref={panel} role={modal ? 'dialog' : 'region'} aria-modal={modal || undefined} aria-labelledby="canvas-title"
      className={`${s.panel} ${modal ? s.modal : ''} ${design ? s.design : ''} ${closing ? s.closing : ''}`}
      style={modal || !rect ? undefined : { top: rect.top, left: rect.left, width: rect.width, height: rect.height }}>
      <header role="presentation">{modal && <span className={s.handle} aria-hidden="true" />}<h2 tabIndex={-1} ref={heading} id="canvas-title">{title}</h2>{design && !modal && <div className={s.toolbar} ref={setToolbar} />}<button onClick={beginClose} aria-label="Cerrar lienzo"><span aria-hidden="true">×</span><span className={s.closeLabel}>{copy.close}</span></button></header>
      <div className={s.body}><CanvasToolbar.Provider value={toolbar}>{children}</CanvasToolbar.Provider></div>
    </div></div>, document.body)
}
