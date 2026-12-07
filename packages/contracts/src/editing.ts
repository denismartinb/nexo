export type CellValue = string | number | boolean | null
export type Cell = { v: CellValue; f?: string; fmt?: 'eur' | 'pct' | 'int' | 'dec2' | 'date' | 'text'; style?: { bold?: boolean; tone?: 'bad' | 'ok' | 'accent' } }
export type SheetTab = { id: string; name: string; frozenRows: number; cells: Record<string, Cell>; cols: { width: number }[] }
export type SheetOp =
  | { op: 'set'; tab: string; a1: string; cell: Cell }
  | { op: 'insert_col'; tab: string; at: string; header: string }
  | { op: 'sort'; tab: string; column: string; direction: 'asc' | 'desc' }
  | { op: 'cond_format'; tab: string; range: string; rule: { type: 'gt' | 'lt'; value: number }; tone: 'bad' | 'ok' | 'accent' }
  | { op: 'add_chart'; tab: string; range: string; type: 'bar' | 'line' | 'donut'; anchor: string }
  | { op: 'add_tab'; name: string }
export type SheetChart = { tab: string; range: string; type: 'bar' | 'line' | 'donut'; anchor: string }
export type SheetContent = { tabs: SheetTab[]; charts?: SheetChart[] }
export type CanvasNode = {
  id: string; type: 'frame' | 'text' | 'rect' | 'ellipse' | 'image' | 'halftone' | 'group'; name: string
  parentId?: string; x: number; y: number; w: number; h: number; rotation?: number; fill?: string
  opacity?: number; radius?: number; locked?: boolean; hidden?: boolean; zIndex?: number; variantOf?: string
  text?: { content: string; font: 'Inter' | 'Inter Tight'; size: number; weight: 400 | 500 | 600 | 700; lineHeight: number; letterSpacing: number; color: string; align: 'left' | 'center' | 'right' }
  image?: { url: string; fit: 'cover' | 'contain' }; preset?: 'a4' | 'post_1_1' | 'story_9_16' | 'slide_16_9' | 'custom'
}
export type CanvasPatchInput = { summary: string; set: { nodeId: string; props: Partial<CanvasNode> }[]; add: CanvasNode[]; remove: string[] }
export type EditorSelection = { kind: 'sheet'; sheet: string; range: string; label: string } | { kind: 'canvas'; nodeIds: string[]; label: string }
