import { randomUUID } from 'node:crypto'
import { applySheetOps, SheetEngine } from '../../packages/sheet/src/index.ts'
import type { CanvasNode } from '../../packages/contracts/src/editing.ts'
import { ArtifactStore } from './artifacts/store.ts'
import { canvasContent, canvasPatch, sheetContent, sheetOps } from './artifacts/editing-schema.ts'
import { Problem } from './mission.ts'
import { publishEditorEvent } from './artifacts/editor-events.ts'

export async function sheetApply(store: ArtifactStore, input: { artifactId: string; version: number; summary: string; ops: unknown }, by = 'nexo') {
  const ops = sheetOps.parse(input.ops)
  const change = { id: randomUUID(), summary: input.summary, ops, by, at: Date.now() }
  const artifact = await store.changeArtifact(input.artifactId, input.version, input.summary, current => {
    if (current.kind !== 'sheet') throw new Problem(409, 'Este archivo no es una hoja.')
    return { ...current, content: { ...sheetContent.parse(applySheetOps(sheetContent.parse(current.content), ops)) } }
  })
  publishEditorEvent(input.artifactId, { type: 'sheet.change', change, version: artifact.version })
  return { artifact, change }
}
export function applyCanvasPatch(nodes: CanvasNode[], input: unknown) {
  const patch = canvasPatch.parse(input), next = new Map(nodes.map(node => [node.id, structuredClone(node)]))
  for (const { nodeId, props } of patch.set) {
    const node = next.get(nodeId)
    if (!node) throw new Problem(400, 'Elemento inexistente.')
    next.set(nodeId, { ...node, ...props })
  }
  const remove = new Set(patch.remove)
  // Removing a frame removes its descendants, never leaves invisible orphaned nodes.
  let size = -1
  while (size !== remove.size) { size = remove.size; for (const node of next.values()) if (node.parentId && remove.has(node.parentId)) remove.add(node.id) }
  for (const id of remove) next.delete(id)
  for (const node of patch.add) {
    if (next.has(node.id)) throw new Problem(400, 'Identificador de elemento duplicado.')
    next.set(node.id, node)
  }
  if (next.size > 2000) throw new Problem(413, 'El lienzo admite hasta 2.000 elementos.')
  for (const node of next.values()) {
    if (node.parentId && !['frame', 'group'].includes(next.get(node.parentId)?.type ?? '')) throw new Problem(400, 'El contenedor debe ser un marco o grupo.')
    const seen = new Set([node.id]); let parent = node.parentId
    while (parent) {
      if (seen.has(parent) || !next.has(parent)) throw new Problem(400, 'La estructura del lienzo no es válida.')
      seen.add(parent); parent = next.get(parent)?.parentId
    }
  }
  return [...next.values()]
}
export async function canvasPatchApply(store: ArtifactStore, input: { artifactId: string; version: number; summary: string; set: unknown[]; add: unknown[]; remove: string[] }, by = 'nexo') {
  const parsed = canvasPatch.parse({ summary: input.summary, set: input.set, add: input.add, remove: input.remove })
  const patch = { ...parsed, id: randomUUID(), by, at: Date.now() }
  if (by === 'nexo') {
    const current = await store.readArtifact(input.artifactId)
    if (current.kind !== 'canvas') throw new Problem(409, 'Este archivo no es un lienzo.')
    const nodes = canvasContent.parse(current.content).nodes
    const affected = [...parsed.set.map(change => nodes.find(node => node.id === change.nodeId)), ...parsed.add].filter((node): node is CanvasNode => !!node).slice(0, 12)
    for (const node of affected) {
      let x = node.x, y = node.y, parent = node.parentId, depth = 0
      while (parent && depth++ < 100) { const ancestor = nodes.find(node => node.id === parent); if (!ancestor) break; x += ancestor.x; y += ancestor.y; parent = ancestor.parentId }
      publishEditorEvent(input.artifactId, { type: 'canvas.cursor', x, y })
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  }
  const artifact = await store.changeArtifact(input.artifactId, input.version, input.summary, current => {
    if (current.kind !== 'canvas') throw new Problem(409, 'Este archivo no es un lienzo.')
    const content = canvasContent.parse(current.content)
    return { ...current, content: { ...content, nodes: applyCanvasPatch(content.nodes, parsed) } }
  })
  publishEditorEvent(input.artifactId, { type: 'canvas.patch', patch, version: artifact.version })
  return { artifact, patch }
}
export async function explainCell(store: ArtifactStore, id: string, tabId: string, a1: string) {
  const artifact = await store.readArtifact(id)
  if (artifact.kind !== 'sheet') throw new Problem(409, 'Este archivo no es una hoja.')
  const content = sheetContent.parse(artifact.content), engine = new SheetEngine(content.tabs)
  const tab = content.tabs.find(tab => tab.id === tabId)
  if (!tab) throw new Problem(404, 'Pestaña inexistente.')
  return { cell: a1, formula: tab.cells[a1]?.f ?? null, value: engine.value(tabId, a1), precedents: engine.precedents(tabId, a1) }
}
