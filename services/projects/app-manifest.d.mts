export type Period = 'day' | 'week' | 'month'
export type AppTask = { id: string; kind: 'threshold' | 'digest'; collection: string; sum: string; date?: string; period: Period
  subject: string; unit: string; above?: number | { collection: string; id: string; field: string }; hour?: number }
export type AppManifest = { version: 1; collections: Record<string, { label: string }>; tasks: AppTask[]; timeZone: string
  classify?: { collection: string; text: string; target: string; labels: string[]; rules: Record<string, string[]>; fallback: string } }
export const MANIFEST_LIMITS: Readonly<{ collections: number; labels: number; tasks: number }>
export function parseManifest(source: unknown): AppManifest
export function fold(value: unknown): string
