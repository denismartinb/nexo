import { Drawer } from 'vaul'
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import './native.css'

export function BottomSheet({ open, close, title, children, fallbackFocus }: {
  open: boolean; close: () => void; title: string; children: ReactNode; fallbackFocus?: RefObject<HTMLElement | null>;
}) {
  const previous = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (open) previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }, [open])
  return <Drawer.Root open={open} autoFocus onOpenChange={value => { if (!value) close() }} snapPoints={[0.4, 0.9]} fadeFromIndex={0}>
    <Drawer.Portal><Drawer.Overlay className="nx-sheet-overlay" /><Drawer.Content className="glass nx-sheet" aria-describedby={undefined}
      onCloseAutoFocus={event => {
        const target = previous.current?.isConnected ? previous.current : fallbackFocus?.current
        if (target) { event.preventDefault(); target.focus({ preventScroll: true }) }
      }}>
      <div className="nx-sheet-handle" aria-hidden="true" /><header><Drawer.Title>{title}</Drawer.Title><Drawer.Close className="nx-icon-button" aria-label="Cerrar">×</Drawer.Close></header>
      <div className="nx-sheet-body">{children}</div>
    </Drawer.Content></Drawer.Portal>
  </Drawer.Root>
}
