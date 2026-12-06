export type DeliverableKind = 'document' | 'table' | 'chart' | 'slides'
export type Cell = string | number | boolean | null
export type ChartSpec = {
  type: 'line' | 'bar'
  label: string
  points: { category: string; value: number }[]
}

export type DeliverableDraft = { title: string } & (
  | { kind: 'document'; markdown: string }
  | { kind: 'table'; columns: string[]; rows: Cell[][] }
  | { kind: 'chart'; chart: ChartSpec }
  | { kind: 'slides'; slides: { title: string; markdown: string }[] }
)

export type DeliverableRef = { id: string; title: string; version: number; href: string; kind: DeliverableKind }
export type DeliverableView = DeliverableRef & { exports: string[] } & (
  | { kind: 'document' | 'slides'; html: string }
  | { kind: 'table'; columns: string[]; rows: Cell[][] }
  | { kind: 'chart'; chart: ChartSpec }
)

export const sharedDeliverablePath = '/entregables/compartidos'
export const deliverablesPath = (missionId: string) => `/v1/missions/${encodeURIComponent(missionId)}/artifacts`
export const deliverableCsp = "default-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
