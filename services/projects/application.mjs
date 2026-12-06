import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { firestoreProjectEvents } from './events.mjs'
import { GcsObjects } from './gcs.mjs'
import { previewTokens, projectsApi } from './http.mjs'
import { FirestoreProjects, Projects, RunnerUploads } from './projects.mjs'
import { Publications, cdnPurge } from './publication.mjs'
import { publicationAsk } from './runner.ts'

export function projectApplication({ authenticate, allowedUploadPrefix, verifiedBuild, env = process.env }) {
  const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const db = new FirestoreProjects(new Firestore({ projectId: env.GOOGLE_CLOUD_PROJECT, databaseId: env.NEXO_FIRESTORE_DATABASE || 'nexo' }))
  const events = firestoreProjectEvents(db)
  const projects = new Projects({ db, objects: new GcsObjects(env.NEXO_PROJECT_BUILDS_BUCKET, auth),
    uploads: new RunnerUploads({ objects: new GcsObjects(env.NEXO_RUNNER_UPLOADS_BUCKET, auth), allowedPrefix: allowedUploadPrefix }),
    verifiedBuild, appendArtifact: events.appendArtifact })
  const sitesDomain = env.NEXO_SITES_DOMAIN
  const publications = new Publications({ projects, sitesDomain, ask: publicationAsk(events.appendAttention),
    ...(sitesDomain ? {
      publicObjects: new GcsObjects(env.NEXO_SITES_BUCKET, auth),
      purge: cdnPurge({ auth, project: env.GOOGLE_CLOUD_PROJECT, urlMap: env.NEXO_SITES_URL_MAP || 'nexo-public-sites', sitesDomain }),
    } : {}),
  })
  const handler = projectsApi({ projects, publications, authenticate, appOrigin: env.NEXO_APP_ORIGIN,
    previewOrigin: env.NEXO_PREVIEW_ORIGIN, tokens: previewTokens({ secret: env.NEXO_PREVIEW_SIGNING_KEY }) })
  const deploy = { publish: ({ uid, missionId, projectId, version, slug }) =>
    publications.propose({ uid, missionId, id: projectId, version, slug }) }
  return { handler, projects, publications, deploy }
}
