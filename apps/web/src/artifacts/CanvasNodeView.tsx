import { useEffect, useMemo, useState } from 'react'
import { Ellipse, Group, Image as KonvaImage, Rect, Text } from 'react-konva'
import type Konva from 'konva'
import type { CanvasNode } from '../../../../packages/contracts/src/editing'

export function CanvasNodeView({ node, all, onSelect, onUpdate, onText, ink, accent, background, interactive = true }: {
  node: CanvasNode; all: CanvasNode[]; onSelect: (id: string) => void; onUpdate: (id: string, props: Partial<CanvasNode>) => void; onText: (id: string) => void; ink: string; accent: string; background: string; interactive?: boolean
}) {
  const [image, setImage] = useState<HTMLImageElement>()
  useEffect(() => {
    if (!node.image?.url) return
    const source = new window.Image(); source.crossOrigin = 'anonymous'; source.referrerPolicy = 'no-referrer'
    source.onload = () => setImage(source); source.src = node.image.url
    return () => { source.onload = null }
  }, [node.image?.url])
  const pattern = useMemo(() => {
    if (node.type !== 'halftone') return
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 240
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = node.fill ?? accent
    for (let y = 0; y < 240; y += 8) for (let x = 0; x < 240; x += 8) {
      const radius = Math.max(0, 3.2 - Math.hypot(x - 120, y - 120) / 45)
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill()
    }
    return canvas
  }, [node.type, node.fill, accent])
  const select = (event: Konva.KonvaEventObject<Event>) => { event.cancelBubble = true; onSelect(node.id) }
  const common = {
    id: node.id, x: node.x, y: node.y, width: node.w, height: node.h, rotation: node.rotation ?? 0, opacity: node.opacity ?? 1, draggable: interactive && !node.locked, listening: interactive, visible: !node.hidden,
    onClick: select, onTap: select,
    onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => { e.cancelBubble = true; onUpdate(node.id, { x: e.target.x(), y: e.target.y() }) },
    onTransformEnd: (e: Konva.KonvaEventObject<Event>) => { e.cancelBubble = true; const shape = e.target; const sx = shape.scaleX(), sy = shape.scaleY(); shape.scaleX(1); shape.scaleY(1); onUpdate(node.id, { x: shape.x(), y: shape.y(), w: Math.max(8, node.w * sx), h: Math.max(8, node.h * sy), rotation: shape.rotation() }) },
  }
  if (node.type === 'frame' || node.type === 'group') return <Group {...common}>
    {node.type === 'frame' && <><Rect width={node.w} height={node.h} fill={node.fill ?? background} cornerRadius={node.radius ?? 0} /><Text y={-25} text={node.name} fontSize={13} fill={ink} /></>}
    {all.filter(child => child.parentId === node.id).sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)).map(child => <CanvasNodeView key={child.id} node={child} all={all} onSelect={onSelect} onUpdate={onUpdate} onText={onText} ink={ink} accent={accent} background={background} interactive={interactive && !node.locked} />)}
  </Group>
  if (node.type === 'text') return <Text {...common} text={node.text?.content ?? ''} fontFamily={node.text?.font ?? 'Inter Tight'} fontSize={node.text?.size ?? 26} fontStyle={(node.text?.weight ?? 600) >= 600 ? 'bold' : 'normal'} lineHeight={node.text?.lineHeight ?? 1.1} letterSpacing={node.text?.letterSpacing ?? 0} align={node.text?.align ?? 'left'} fill={node.text?.color ?? ink} onDblClick={() => onText(node.id)} onDblTap={() => onText(node.id)} />
  if (node.type === 'ellipse') return <Group {...common}><Ellipse x={node.w / 2} y={node.h / 2} radiusX={node.w / 2} radiusY={node.h / 2} fill={node.fill ?? accent} /></Group>
  if (node.type === 'image') {
    const scale = image ? (node.image?.fit === 'contain' ? Math.min : Math.max)(node.w / image.width, node.h / image.height) : 1
    const width = image ? image.width * scale : node.w, height = image ? image.height * scale : node.h
    return <Group {...common} clipX={0} clipY={0} clipWidth={node.w} clipHeight={node.h}><KonvaImage image={image} x={(node.w - width) / 2} y={(node.h - height) / 2} width={width} height={height} /></Group>
  }
  if (node.type === 'halftone') return <Rect {...common} fillPatternImage={pattern as unknown as HTMLImageElement} fillPatternScaleX={node.w / 240} fillPatternScaleY={node.h / 240} />
  return <Rect {...common} fill={node.fill ?? accent} cornerRadius={node.radius ?? 0} />
}
