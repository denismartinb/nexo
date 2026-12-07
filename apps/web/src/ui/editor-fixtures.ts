import type { CanvasNode, SheetContent } from '../../../../packages/contracts/src/editing'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import { applySheetOps } from '../../../../packages/sheet/src/index'
import type { EditorTransport } from '../artifacts/useEditor'

export const sheet: SheetContent = { tabs: [{ id: 'budget', name: 'Presupuesto', frozenRows: 1, cols: [{ width: 210 }, { width: 110 }, { width: 120 }, { width: 120 }], cells: {
  A1: { v: 'Partida' }, B1: { v: 'Cantidad' }, C1: { v: 'Precio', fmt: 'eur' }, D1: { v: 'Subtotal', fmt: 'eur' },
  A2: { v: 'Muebles de cocina' }, B2: { v: 1 }, C2: { v: 6400, fmt: 'eur' }, D2: { v: null, f: '=B2*C2', fmt: 'eur' },
  A3: { v: 'Mano de obra' }, B3: { v: 1 }, C3: { v: 4800, fmt: 'eur' }, D3: { v: null, f: '=B3*C3', fmt: 'eur' },
  A4: { v: 'Electrodomésticos' }, B4: { v: 2 }, C4: { v: 1600, fmt: 'eur' }, D4: { v: null, f: '=B4*C4', fmt: 'eur' },
  A6: { v: 'Total', style: { bold: true } }, D6: { v: null, f: '=SUMA(D2:D4)', fmt: 'eur', style: { bold: true } },
} }] }
export function canvas(): CanvasNode[] {
  const css = getComputedStyle(document.documentElement), token = (key: string) => css.getPropertyValue(key).trim()
  return [
    { id: 'a4', type: 'frame', name: 'Cartel A4', x: 0, y: 0, w: 620, h: 877, preset: 'a4', fill: token('--nx-surface') },
    { id: 'halftone', parentId: 'a4', type: 'halftone', name: 'Semitono', x: 230, y: 350, w: 390, h: 390, fill: token('--nx-accent') },
    { id: 'title', parentId: 'a4', type: 'text', name: 'Título del cartel', x: 48, y: 70, w: 525, h: 180, text: { content: 'Mercadillo\nde Navidad.', font: 'Inter Tight', size: 74, weight: 600, lineHeight: 1, letterSpacing: -2, color: token('--nx-ink'), align: 'left' } },
    { id: 'date', parentId: 'a4', type: 'text', name: 'Fecha', x: 48, y: 285, w: 480, h: 80, text: { content: '13 y 14 de diciembre\nPlaza Mayor · De 10 a 20 h', font: 'Inter', size: 24, weight: 400, lineHeight: 1.4, letterSpacing: 0, color: token('--nx-ink'), align: 'left' } },
    { id: 'variant', variantOf: 'a4', type: 'frame', name: 'B · Musgo', x: 680, y: 0, w: 620, h: 877, preset: 'a4', fill: token('--nx-swatch-4') },
    { id: 'variant-title', parentId: 'variant', type: 'text', name: 'Título variante', x: 48, y: 70, w: 525, h: 180, text: { content: 'Una Navidad\npara compartir.', font: 'Inter Tight', size: 70, weight: 600, lineHeight: 1, letterSpacing: -2, color: token('--nx-surface'), align: 'left' } },
  ]
}
/** Story-only versioned transport: product editors never depend on this module. */
export function memoryTransport(kind: 'sheet' | 'canvas', initial: Record<string, unknown>): EditorTransport {
  let content = structuredClone(initial), version = 1
  const snapshots = new Map<number, Record<string, unknown>>([[1, structuredClone(content)]])
  return async <T>(_path: string, body?: unknown) => {
    let summary = ''
    if (body) {
      const input = body as { version: number; restoreVersion?: number; summary: string; ops?: Parameters<typeof applySheetOps>[1]; set?: { nodeId: string; props: Partial<CanvasNode> }[]; add?: CanvasNode[]; remove?: string[]; useVariant?: string }
      if (input.version !== version) throw new Error('Esta versión ha cambiado.')
      if (input.restoreVersion) content = structuredClone(snapshots.get(input.restoreVersion)!)
      else if (kind === 'sheet') content = { ...applySheetOps(content as SheetContent, input.ops!) }
      else {
        const nodes = content.nodes as CanvasNode[]
        if (input.useVariant) {
          const chosen = nodes.find(node => node.id === input.useVariant)!, original = nodes.find(node => node.id === chosen.variantOf)!
          const archived = new Set(nodes.filter(node => node.id === original.id || node.variantOf === original.id && node.id !== chosen.id).map(node => node.id))
          for (const node of nodes) if (node.parentId && archived.has(node.parentId)) archived.add(node.id)
          content = { ...content, nodes: nodes.filter(node => !archived.has(node.id)).map(node => node.id === chosen.id ? { ...node, variantOf: undefined, x: original.x, y: original.y } : node), archivedNodes: nodes.filter(node => archived.has(node.id)) }
        } else content = { ...content, nodes: [...nodes.filter(node => !input.remove?.includes(node.id)).map(node => ({ ...node, ...input.set?.find(change => change.nodeId === node.id)?.props })), ...(input.add ?? [])] }
      }
      version++; summary = input.summary ?? 'Cambio deshecho'; snapshots.set(version, structuredClone(content))
    }
    const artifact: ArtifactRecord = { id: 'story', title: 'Reforma de la cocina', kind, version, updatedAt: 0, palette: 'brisa', collaborators: [], link: { enabled: false, perm: 'view' }, content, summary }
    return { artifact, content, change: { summary }, patch: { summary } } as T
  }
}
