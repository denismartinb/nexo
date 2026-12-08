import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { deliverableService, isDeliverableRoute, sharedArtifactsRoute } from '../runner/artifacts/service.ts'
import { firestoreProjectEvents } from './events.mjs'
import { GcsObjects } from './gcs.mjs'
import { previewTokens, projectsApi } from './http.mjs'
import { FirestoreProjects, Projects, RunnerUploads } from './projects.mjs'
import { Publications, cdnPurge } from './publication.mjs'
import { publicationAsk } from './runner.ts'

export function projectApplication({ authenticate, allowedUploadPrefix, appData, env = process.env }) {
  const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  const firestore = new Firestore({ projectId: env.GOOGLE_CLOUD_PROJECT, databaseId: env.NEXO_FIRESTORE_DATABASE || 'nexo' })
  const prefix = env.NEXO_COLLECTION_PREFIX || ''
  const usersCollection = prefix + 'users'
  const db = new FirestoreProjects(firestore, usersCollection)
  const events = firestoreProjectEvents(db, Date.now, usersCollection)
  const uploadsBucket = env.NEXO_RUNNER_UPLOADS_BUCKET || env.NEXO_RUNNER_ARTIFACT_BUCKET
  const deliverables = uploadsBucket ? deliverableService({ db: firestore, usersCollection,
    bucket: uploadsBucket, origin: env.NEXO_APP_ORIGIN, shareCollection: prefix + 'nexo_artifact_shares_v1', auth }) : undefined
  const projects = new Projects({ db, objects: new GcsObjects(env.NEXO_PROJECT_BUILDS_BUCKET, auth),
    uploads: new RunnerUploads({ objects: new GcsObjects(uploadsBucket, auth), allowedPrefix: allowedUploadPrefix }),
    appendArtifact: events.appendArtifact })
  const sitesDomain = env.NEXO_SITES_DOMAIN
  const sitesOrigin = env.NEXO_SITES_ORIGIN
  const publications = new Publications({ projects, sitesDomain, sitesOrigin, appData, ask: publicationAsk(events.appendAttention),
    ...(sitesDomain || sitesOrigin ? {
      publicObjects: new GcsObjects(env.NEXO_SITES_BUCKET, auth),
      ...(sitesDomain ? { purge: cdnPurge({ auth, project: env.GOOGLE_CLOUD_PROJECT, urlMap: env.NEXO_SITES_URL_MAP || 'nexo-public-sites', sitesDomain }) } : {}),
    } : {}),
  })
  const handleProjects = projectsApi({ projects, publications, authenticate, appOrigin: env.NEXO_APP_ORIGIN,
    previewOrigin: env.NEXO_PREVIEW_ORIGIN, tokens: previewTokens({ secret: env.NEXO_PREVIEW_SIGNING_KEY }) })
  const deploy = { publish: ({ uid, missionId, projectId, version, slug }) =>
    publications.propose({ uid, missionId, id: projectId, version, slug }) }
  async function handler(request) {
    const pathname = new URL(request.url).pathname
    if (!deliverables || !isDeliverableRoute(pathname)) return handleProjects(request)
    const session = pathname === sharedArtifactsRoute ? undefined : await authenticate(request)
    return deliverables.handle(request, session?.uid)
  }
  return { handler, projects, publications, deploy, deliverables }
}
