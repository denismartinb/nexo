import { Problem } from '../mission.ts'
import { canvasContent } from './editing-schema.ts'

export function chooseCanvasVariant(input: unknown, nodeId: string) {
  const content = canvasContent.parse(input), chosen = content.nodes.find(node => node.id === nodeId)
  const original = content.nodes.find(node => node.id === chosen?.variantOf)
  if (!chosen?.variantOf || chosen.type !== 'frame' || original?.type !== 'frame' || original.parentId || chosen.parentId) throw new Problem(400, 'Elige una variante de marco válida.')
  const archive = new Set(content.nodes.filter(node => node.id === original.id || node.variantOf === original.id && node.id !== chosen.id).map(node => node.id))
  let size = -1
  while (size !== archive.size) { size = archive.size; for (const node of content.nodes) if (node.parentId && archive.has(node.parentId)) archive.add(node.id) }
  const { variantOf: _, ...selected } = chosen
  return canvasContent.parse({
    nodes: content.nodes.filter(node => !archive.has(node.id)).map(node => node.id === chosen.id ? { ...selected, x: original.x, y: original.y } : node),
    archivedNodes: [...(content.archivedNodes ?? []), ...content.nodes.filter(node => archive.has(node.id))],
  })
}
