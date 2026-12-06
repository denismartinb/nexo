import { GcsObjects } from './gcs.mjs'
import { firestoreProjectEvents } from './events.mjs'
import { FirestoreProjects, ProjectError, Projects, RunnerUploads } from './projects.mjs'

export const isProjectError = error => error instanceof ProjectError

export function projectStorage(env, firestore) {
  const users = (env.NEXO_COLLECTION_PREFIX || '') + 'users'
  const db = new FirestoreProjects(firestore, users)
  const uploads = new GcsObjects(env.NEXO_RUNNER_ARTIFACT_BUCKET)
  const projects = new Projects({ db, objects: new GcsObjects(env.NEXO_PROJECT_BUILDS_BUCKET),
    uploads: new RunnerUploads({ objects: uploads, allowedPrefix: ({ uid, missionId, artifactId }) =>
      `users/${uid}/missions/${missionId}/project-builds/${artifactId}/` }),
    verifiedBuild: async ({ uri }) => !!(await uploads.read(uri.slice(('gs://' + uploads.bucket + '/').length) + '/nexo-attestation.json')),
    appendArtifact: firestoreProjectEvents(db, Date.now, users).appendArtifact,
  })
  return {
    write: uploads.put.bind(uploads), read: uploads.read.bind(uploads),
    async ingest({ title, ...receipt }) {
      await projects.create(receipt.uid, { id: receipt.projectId, title, missionId: receipt.missionId, launchSeq: receipt.launchSeq })
      return projects.ingest(receipt)
    },
  }
}
