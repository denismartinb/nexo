import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { vertexDeliverableModel } from './artifacts/model.ts'
import { deliverableService } from './artifacts/service.ts'
import { addUsage, emptyUsage, type Tokens } from './budget.ts'
import { FileRunnerObjects, GcsRunnerObjects } from './objects.ts'
import { runMission } from './runner.ts'
import { ScriptedAgent } from './scripted-model.ts'
import { VertexSearch } from './search.ts'
import { SdkSession } from './session.ts'
import { FirestoreRunnerStore, MemoryRunnerStore } from './store.ts'
import type { DeliverableTool } from './tools/types.ts'
import { googleCredentials, opus, startVertex } from './vertex.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

function required(name: string, fallback?: string) {
  const value = process.env[name] ?? fallback
  if (!value) throw new Error('Falta la configuración ' + name + '.')
  return value
}
function identifier(name: string, fallback?: string) {
  const value = required(name, fallback)
  if (!/^[\w-]{1,128}$/.test(value)) throw new Error('Configuración no válida: ' + name + '.')
  return value
}

async function main() {
  const local = process.env.NEXO_RUNNER_STORE === 'memory'
  const scripted = process.env.NEXO_RUNNER_MODEL === 'scripted'
  if (scripted && (!local || process.env.NODE_ENV === 'production')) throw new Error('Modo guionizado no permitido.')
  const userId = identifier('USER_ID', local ? 'local' : undefined)
  const missionId = identifier('MISSION_ID', local ? 'local' : undefined)
  const project = identifier('GOOGLE_CLOUD_PROJECT', 'mov-dev19')
  const budget = Number(process.env.NEXO_RUNNER_BUDGET_CENTS ?? 500)
  const dailyBudgetCents = Number(process.env.NEXO_RUNNER_DAILY_BUDGET_CENTS ?? 2500)
  if (![budget, dailyBudgetCents].every(value => Number.isFinite(value) && value > 0)) throw new Error('Presupuesto de ejecución no válido.')
  const credentials = googleCredentials(process.env.GCP_DEV19_SA_KEY)
  const auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
  const scratch = await mkdtemp(join(tmpdir(), 'nexo-runner-'))
  const localResults = local ? resolve(required('NEXO_RUNNER_RESULTS')) : undefined
  const work = process.env.NEXO_RUNNER_WORKSPACE ?? (local ? join(scratch, 'work') : '/work')
  const profile = join(scratch, 'profile')
  let proxy: Awaited<ReturnType<typeof startVertex>> | undefined
  let db: Firestore | undefined
  const stop = new AbortController()
  let deadline: ReturnType<typeof setTimeout> | undefined
  const onStop = () => {
    if (stop.signal.aborted) return
    stop.abort()
    deadline = setTimeout(() => process.exit(0), 19_000)
    deadline.unref()
  }
  process.once('SIGTERM', onStop)
  try {
    await mkdir(work, { recursive: true })
    const bucket = localResults ? undefined : required('NEXO_RUNNER_ARTIFACT_BUCKET')
    const launchSeq = localResults ? undefined : Number(required('NEXO_RUNNER_SEQ'))
    const prefix = process.env.NEXO_COLLECTION_PREFIX ?? ''
    const objects = localResults ? new FileRunnerObjects(localResults) : new GcsRunnerObjects(auth, bucket!, userId, missionId)
    const store = localResults ? new MemoryRunnerStore(missionId, {
      goal: required('NEXO_RUNNER_GOAL'), state: 'queued', usage: emptyUsage(budget),
    }) : new FirestoreRunnerStore(db = new Firestore({ projectId: project,
      databaseId: process.env.NEXO_FIRESTORE_DATABASE ?? 'nexo', credentials }), userId, missionId,
    prefix + 'users', launchSeq)
    const search = new VertexSearch(project, auth)
    const workspace = new LocalRunnerWorkspace({ root: work, uploader: objects.upload })
    const origin = process.env.NEXO_APP_ORIGIN
    let deliverable: DeliverableTool | undefined
    if (db && bucket && origin) {
      const service = deliverableService({ db, auth, bucket, origin, usersCollection: prefix + 'users',
        shareCollection: prefix + 'nexo_artifact_shares_v1' })
      const conversionWorkspace = service.localWorkspace(work)
      deliverable = (input, signal, remaining, charge) => {
        if (remaining < 25) throw new Error('No queda presupuesto suficiente para generar el entregable.')
        const model = vertexDeliverableModel(project, async (url, body) => {
          signal.throwIfAborted()
          const client = await auth.getClient()
          const { data } = await client.request<{ usage?: Tokens }>({ url, method: 'POST', data: body, signal, timeout: 90_000, retry: false })
          if (data.usage) charge(addUsage(emptyUsage(), opus, data.usage))
          return data
        }, 4096)
        return service.bindTool(conversionWorkspace, model, { uid: userId, missionId, launchSeq })(input)
      }
    }
    const session = scripted ? new ScriptedAgent() : new SdkSession({ cwd: work, profile, objects,
      proxy: proxy = await startVertex(auth, project),
    })
    await runMission({ store, session, workspace, missionId, dailyBudgetCents, deliverable, signal: stop.signal,
      search: query => scripted ? Promise.resolve({ provider: 'google-search-vertex', text: 'Fuente guionizada.',
        sources: [{ title: 'Fuente de prueba', url: 'https://example.com' }], usage: { inputTokens: 1, outputTokens: 1 } }) : search.search({ query }),
    })
    const mission = await store.mission()
    if (localResults && store instanceof MemoryRunnerStore) {
      await mkdir(localResults, { recursive: true })
      await writeFile(join(localResults, 'result.json'), JSON.stringify({ mission, events: store.events, artifacts: [...store.deliveries.values()] }, null, 2))
      console.log(JSON.stringify({ state: mission.state, usage: mission.usage, artifacts: store.deliveries.size }))
    }
    if (mission.state === 'failed') process.exitCode = 1
  } finally {
    proxy?.close()
    await db?.terminate()
    await rm(scratch, { recursive: true, force: true })
    process.off('SIGTERM', onStop)
    if (deadline) clearTimeout(deadline)
  }
}

if (import.meta.main) {
  await main().catch(() => { console.error('El runner no pudo completar la ejecución.'); process.exitCode = 1 })
}
