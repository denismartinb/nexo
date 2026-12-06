import assert from 'node:assert/strict'
import { test } from 'node:test'
import { latestWebArtifact, selectedProjectVersion, type ResultEvent } from './project-artifact.ts'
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
