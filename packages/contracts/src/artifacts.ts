/** Standalone artifact wire contract; structurally compatible with v2.1. */
export type Palette = 'brisa' | 'grafito' | 'musgo'
export type ArtifactKindV21 = 'report' | 'pdf' | 'doc' | 'sheet' | 'canvas' | 'site' | 'image'
export type SharePerm = 'view' | 'comment' | 'edit'
export type Collaborator = { uid?: string; email: string; name: string; color: string; perm: SharePerm; isNexo?: boolean }
export type ArtifactSelection =
  | { kind: 'pdf'; page: number; blockId: string; label: string }
  | { kind: 'doc'; from: number; to: number; text: string; label: string }
  | { kind: 'sheet'; sheet: string; range: string; label: string }
  | { kind: 'canvas'; nodeIds: string[]; label: string }
export type ArtifactRecord = {
  id: string; kind: ArtifactKindV21; title: string; version: number; missionId?: string; routineId?: string
  palette: Palette; collaborators: Collaborator[]; link: { enabled: boolean; perm: SharePerm; expiresAt?: number;generation?:string };access?:SharePerm|'owner'
  updatedAt: number; content: Record<string, unknown>; summary: string;ownerEmail?:string
}
export type ArtifactVersion = Pick<ArtifactRecord, 'id' | 'title' | 'version' | 'updatedAt' | 'summary'>
export type ExportFormat = 'pdf' | 'docx' | 'md' | 'xlsx' | 'csv' | 'png' | 'jpg' | 'gdocs' | 'gsheets' | 'link'
export type ExportJob = { id: string; artifactId: string; version: number; format: ExportFormat; state: 'approval' | 'queued' | 'running' | 'ready' | 'failed'; href?: string; error?: string;approval?:{summary:string;preview:string} }
export const EXPORTS: Record<ArtifactKindV21, ExportFormat[]> = {
  report: ['pdf', 'link'], pdf: ['pdf', 'link', 'docx'], doc: ['pdf', 'docx', 'gdocs', 'md'],
  sheet: ['xlsx', 'gsheets', 'pdf', 'csv'], canvas: ['png', 'jpg', 'pdf', 'link'], site: ['link'], image: ['png', 'jpg'],
}
export type PdfTemplate = 'proposal' | 'report' | 'itinerary' | 'invoice' | 'cv' | 'guide'
export type PdfBlock =
  | { id: string; type: 'cover'; eyebrow: string; title: string; subtitle: string }
  | { id: string; type: 'section_header'; number: string; title: string }
  | { id: string; type: 'heading'; text: string }
  | { id: string; type: 'paragraph'; text: string }
  | { id: string; type: 'kpis'; items: { value: string; label: string }[] }
  | { id: string; type: 'table'; columns: string[]; rows: string[][]; totalRow?: string[] }
  | { id: string; type: 'bar_chart'; title: string; bars: { label: string; value: number; highlight?: boolean }[] }
  | { id: string; type: 'callouts'; items: { value: string; label: string; accent?: boolean }[] }
  | { id: string; type: 'toc' }
  | { id: string; type: 'image'; url: string; caption?: string }
  | { id: string; type: 'page_break' }
export type PdfSpec = { template: PdfTemplate; palette: Palette; size: 'A4' | 'Letter'; orientation: 'portrait' | 'landscape'; brand?: { name: string; logoUrl?: string }; footer: string; blocks: PdfBlock[] }
export type DocNode = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: DocNode[] }
export type EditProposal = { id: string; artifactId: string; summary: string; changes: { from: number; to: number; insert: string }[]; state: 'proposed' | 'accepted' | 'rejected' | 'stale'; createdAt: number }
export const selectionChip = (selection: ArtifactSelection) => selection.label
export const exportNeedsApproval = (action: { type: 'download' | 'link' } | { type: 'send'; to: string }) => action.type === 'send'
