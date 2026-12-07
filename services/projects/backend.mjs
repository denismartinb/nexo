import { GcsObjects } from './gcs.mjs'
import { artifactDigest } from '../runner/transfer.ts'
import { firestoreProjectEvents } from './events.mjs'
import { FirestoreProjects, ProjectError, Projects, RunnerUploads, projectKey } from './projects.mjs'

export const isProjectError = error => error instanceof ProjectError

export function projectStorage(env, firestore) {
  const users = (env.NEXO_COLLECTION_PREFIX || '') + 'users'
  const db = new FirestoreProjects(firestore, users)
  const uploads = new GcsObjects(env.NEXO_RUNNER_ARTIFACT_BUCKET)
  const projects = new Projects({ db, objects: new GcsObjects(env.NEXO_PROJECT_BUILDS_BUCKET),
    uploads: new RunnerUploads({ objects: uploads, allowedPrefix: ({ uid, missionId, artifactId }) =>
      `users/${uid}/missions/${missionId}/project-builds/${artifactId}/` }),
    digestDelivery: artifactDigest,
    appendArtifact: firestoreProjectEvents(db, Date.now, users).appendArtifact,
  })
  return {
    write: uploads.put.bind(uploads), read: uploads.read.bind(uploads),
    async checkout(uid, id, version, write) {
      const project = await db.get(projectKey(uid, id))
      if (!project) return undefined
      return projects.checkout(uid, id, version ?? project.latest, write)
    },
    async ingest({ title, ...receipt }) {
      await projects.create(receipt.uid, { id: receipt.projectId, title, missionId: receipt.missionId, launchSeq: receipt.launchSeq })
      return projects.ingest(receipt)
    },
  }
}
