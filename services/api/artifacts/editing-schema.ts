import { z } from 'zod'

const id = z.string().regex(/^[\w-]{1,128}$/)
const a1 = z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}$/)
const range = z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}(?::[A-Z]{1,3}[1-9]\d{0,6})?$/)
const tone = z.enum(['bad', 'ok', 'accent'])
const cell = z.object({ v: z.union([z.string().max(10000), z.number().finite(), z.boolean(), z.null()]), f: z.string().max(2000).startsWith('=').optional(), fmt: z.enum(['eur', 'pct', 'int', 'dec2', 'date', 'text']).optional(), style: z.object({ bold: z.boolean().optional(), tone: tone.optional() }).strict().optional() }).strict()
export const sheetContent = z.object({ tabs: z.array(z.object({ id, name: z.string().min(1).max(80), frozenRows: z.number().int().min(0).max(20), cells: z.record(a1, cell), cols: z.array(z.object({ width: z.number().min(40).max(800) }).strict()).max(200) }).strict()).min(1).max(30), charts: z.array(z.object({ tab: id, range, type: z.enum(['bar', 'line', 'donut']), anchor: a1 }).strict()).max(100).optional() }).strict()
export const sheetOps = z.array(z.discriminatedUnion('op', [
  z.object({ op: z.literal('set'), tab: id, a1, cell }).strict(),
  z.object({ op: z.literal('insert_col'), tab: id, at: z.string().regex(/^[A-Z]{1,3}$/), header: z.string().max(160) }).strict(),
  z.object({ op: z.literal('sort'), tab: id, column: z.string().regex(/^[A-Z]{1,3}$/), direction: z.enum(['asc', 'desc']) }).strict(),
  z.object({ op: z.literal('cond_format'), tab: id, range, rule: z.object({ type: z.enum(['gt', 'lt']), value: z.number().finite() }).strict(), tone }).strict(),
  z.object({ op: z.literal('add_chart'), tab: id, range, type: z.enum(['bar', 'line', 'donut']), anchor: a1 }).strict(),
  z.object({ op: z.literal('add_tab'), name: z.string().min(1).max(80) }).strict(),
])).min(1).max(2000)
const color = z.string().max(100).refine(value => /^(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/]+\)|[a-z]+)$/i.test(value))
const coordinate = z.number().finite().min(-100000).max(100000)
export const canvasNode = z.object({
  id, type: z.enum(['frame', 'text', 'rect', 'ellipse', 'image', 'halftone', 'group']), name: z.string().max(160), parentId: id.optional(),
  x: coordinate, y: coordinate, w: z.number().positive().max(20000), h: z.number().positive().max(20000), rotation: z.number().min(-360).max(360).optional(),
  fill: color.optional(), opacity: z.number().min(0).max(1).optional(), radius: z.number().min(0).max(10000).optional(), locked: z.boolean().optional(), hidden: z.boolean().optional(), zIndex: z.number().int().min(-10000).max(10000).optional(), variantOf: id.optional(),
  preset: z.enum(['a4', 'post_1_1', 'story_9_16', 'slide_16_9', 'custom']).optional(),
  text: z.object({ content: z.string().max(20000), font: z.enum(['Inter', 'Inter Tight']), size: z.number().min(4).max(1000), weight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700)]), lineHeight: z.number().min(.5).max(5), letterSpacing: z.number().min(-20).max(100), color, align: z.enum(['left', 'center', 'right']) }).strict().optional(),
  image: z.object({ url: z.string().max(2048).refine(value => /^\/v1\/[\w/?.=&%-]+$/.test(value) || /^https:\/\//.test(value)), fit: z.enum(['cover', 'contain']) }).strict().optional(),
}).strict()
export const canvasContent = z.object({ nodes: z.array(canvasNode).max(2000), archivedNodes: z.array(canvasNode).max(2000).optional() }).strict()
export const canvasPatch = z.object({ summary: z.string().min(1).max(500), set: z.array(z.object({ nodeId: id, props: canvasNode.omit({ id: true }).partial() }).strict()).max(2000), add: z.array(canvasNode).max(2000), remove: z.array(id).max(2000) }).strict()
export const versionInput = z.number().int().positive()
