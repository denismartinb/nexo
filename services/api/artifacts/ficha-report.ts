import { createHash } from 'node:crypto'
import type { ArtifactRecord, PdfBlock, PdfSpec } from '../../../packages/contracts/src/artifacts.ts'
import type { Ficha } from '../../../packages/contracts/src/ficha.ts'
import type { RunnerTransaction, RunnerStore } from '../runner-store.ts'
import { ArtifactStore } from './store.ts'

export function saveFichaReport(tx: RunnerTransaction, store: RunnerStore, uid: string, missionId: string, ficha: Ficha, at: number) {
  const id = 'ficha-' + createHash('sha256').update(JSON.stringify([uid, missionId])).digest('hex')
  const blocks: PdfBlock[] = [{ id: 'cover', type: 'cover', eyebrow: 'Ficha de misión', title: ficha.title, subtitle: ficha.facts.join(' · ') }]
  for (const { key, title, body } of ficha.sections) {
    blocks.push({ id: key + '-title', type: 'heading', text: title })
    if (body.type === 'table') blocks.push({ id: key, type: 'table', columns: body.columns, rows: body.rows })
    else if (body.type === 'options') blocks.push({ id: key, type: 'table', columns: ['Opción', 'Valor', 'Detalle'],
      rows: body.items.map(item => [item.label, item.value, [item.note, item.recommended ? 'Recomendado' : ''].filter(Boolean).join(' · ')]) })
    else if (body.type === 'text' || body.type === 'media' || body.type === 'chips') blocks.push({ id: key, type: 'paragraph',
      text: body.type === 'text' ? body.text : body.type === 'media' ? body.caption : body.items.filter(item => item.on).map(item => item.label).join(' · ') })
  }
  const spec: PdfSpec = { template: 'report', palette: 'brisa', size: 'A4', orientation: 'portrait', footer: ficha.title, blocks }
  const record: ArtifactRecord = { id, missionId, kind: 'report', title: ficha.title, palette: spec.palette, content: { spec }, version: 1,
    collaborators: [], link: { enabled: false, perm: 'view' }, updatedAt: at, summary: 'Ficha terminada' }
  const artifacts = new ArtifactStore(store)
  const path = artifacts.path(id, uid)
  tx.set(path, record)
  tx.set(path + '/versions/1', record)
  tx.set(artifacts.index(id), { owner: uid })
  return id
}
