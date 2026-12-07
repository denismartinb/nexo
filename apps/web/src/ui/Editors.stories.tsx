import { useMemo } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { SheetEditor } from '../artifacts/SheetEditor'
import { CanvasEditor } from '../artifacts/CanvasEditor'
import { canvas, memoryTransport, sheet } from './editor-fixtures'

const meta = { title: 'Artefactos/Editores', parameters: { layout: 'fullscreen' } } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>
function SheetPreview({ readOnly = false, large = false }: { readOnly?: boolean; large?: boolean }) {
  const content = useMemo(() => {
    const next = structuredClone(sheet)
    if (large) for (let row = 7; row <= 5000; row++) for (let col = 0; col < 20; col++) next.tabs[0].cells[String.fromCharCode(65 + col) + row] = { v: row * (col + 1) }
    return next
  }, [large])
  const transport = useMemo(() => memoryTransport('sheet', content), [content])
  return <div style={{ height: '100dvh' }}><SheetEditor artifactId="story" initialTabs={content.tabs} transport={transport} live={false} readOnly={readOnly} /></div>
}
function CanvasPreview({ readOnly = false }: { readOnly?: boolean }) {
  const nodes = useMemo(canvas, []), transport = useMemo(() => memoryTransport('canvas', { nodes }), [nodes])
  return <div style={{ height: '100dvh' }}><CanvasEditor artifactId="story" initialNodes={nodes} transport={transport} live={false} readOnly={readOnly} /></div>
}
export const Hoja: Story = { render: () => <SheetPreview /> }
export const HojaGrande: Story = { render: () => <SheetPreview large /> }
export const HojaHistorica: Story = { render: () => <SheetPreview readOnly /> }
export const Lienzo: Story = { render: () => <CanvasPreview /> }
export const LienzoHistorico: Story = { render: () => <CanvasPreview readOnly /> }
