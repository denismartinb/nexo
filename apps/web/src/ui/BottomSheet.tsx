import { Drawer } from 'vaul'
import type { ReactNode } from 'react'
import './native.css'

export function BottomSheet({ open, close, title, children }: { open: boolean; close: () => void; title: string; children: ReactNode }) {
  return <Drawer.Root open={open} onOpenChange={value => { if (!value) close() }} snapPoints={[0.4, 0.9]} fadeFromIndex={0}>
    <Drawer.Portal><Drawer.Overlay className="nx-sheet-overlay" /><Drawer.Content className="glass nx-sheet" aria-describedby={undefined}>
      <div className="nx-sheet-handle" aria-hidden="true" /><header><Drawer.Title>{title}</Drawer.Title><Drawer.Close className="nx-icon-button" aria-label="Cerrar">×</Drawer.Close></header>
      <div className="nx-sheet-body">{children}</div>
    </Drawer.Content></Drawer.Portal>
  </Drawer.Root>
}
