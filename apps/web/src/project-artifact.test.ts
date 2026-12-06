import assert from 'node:assert/strict'
import { test } from 'node:test'
import { artifactRevision, latestWebArtifact, selectedProjectVersion, type ResultEvent } from './project-artifact.ts'
import { mergeSnapshot } from './live-sync.ts'

test('artifact.updated refreshes the current site and does not replace an explicitly selected version', () => {
  const created: ResultEvent = { type: 'artifact.created', seq: 2, at: 10, missionId: 'm',
    artifact: { id: 'p', kind: 'web', title: 'Sitio', version: 1, href: '/v1/projects/p/versions/1' } }
  const updated: ResultEvent = { ...created, type: 'artifact.updated', seq: 4, artifact: { ...created.artifact, version: 2 } }
  assert.equal(latestWebArtifact([{ id: 1 }, updated, created])?.artifact.version, 2)
  assert.equal(latestWebArtifact([{ id: 1 }, { ...updated, artifact: { ...updated.artifact, kind: 'document' } }]), undefined)
  assert.equal(selectedProjectVersion([{ version: 2 }, { version: 1 }], null), 2)
  assert.equal(selectedProjectVersion([{ version: 2 }, { version: 1 }], 1), 1)
  const latest = { id: 'm', events: [created, updated] }
  assert.equal(mergeSnapshot(latest, { id: 'm', events: [created] }), latest)
})

test('las consultas de entregables ignoran eventos que no cambian sus artefactos', () => {
  const created: ResultEvent = { type: 'artifact.created', seq: 2, at: 10, missionId: 'm',
    artifact: { id: 'p', kind: 'document', title: 'Informe', version: 1, href: '/v1/missions/m/artifacts/p' } }
  const updated: ResultEvent = { ...created, type: 'artifact.updated', seq: 4, artifact: { ...created.artifact, version: 2 } }
  const status: ResultEvent = { type: 'status.changed', seq: 5, at: 20, missionId: 'm', phrase: 'Preparando el informe' }
  assert.equal(artifactRevision([{ id: 1 }, status]), 0)
  assert.equal(artifactRevision([updated, created, status]), 4)
  assert.equal(artifactRevision([updated, created, status], 'p'), 4)
  assert.equal(artifactRevision([updated, created, status], 'otro'), 0)
})
