import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { GoogleAuth } from 'google-auth-library'
import { run, tokenCost } from './runner.mjs'

const { EVAL_GCP_PROJECT: project, EVAL_GCP_REGION: region, EVAL_IAP_TOKEN: iapToken } = process.env
const model = 'claude-opus-5-5'
if (!/^[a-z][a-z0-9-]{4,29}$/.test(project ?? '') || !/^[a-z]+-[a-z]+\d+$/.test(region ?? '') || !iapToken)
  throw new Error('Faltan el entorno dev y la identidad IAP de las evaluaciones.')
const auth = await new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' }).getClient()
const expectedImage = region + '-docker.pkg.dev/' + project + '/nexo-agente/nexo-api@'
const runResource = 'https://run.googleapis.com/v2/projects/' + project + '/locations/' + region + '/services/'

async function revision(name) {
  const req = url => auth.request({ url, timeout: 15_000 }).then(result => result.data)
  const service = await req(runResource + name)
  const target = service.trafficStatuses?.find(entry => entry.percent === 100)
  if (service.reconciling || !target || !target.revision)
    throw new Error('Cloud Run no tiene una revisión estable con el 100% del tráfico: ' + name)
  const value = await req(runResource + name + '/revisions/' + target.revision)
  const image = value.containers?.[0]?.image
  const digest = image?.slice(expectedImage.length)
  if (!image?.startsWith(expectedImage) || !/^sha256:[a-f0-9]{64}$/.test(digest))
    throw new Error('La imagen dev no está fijada al repositorio y digest esperados.')
  return { uri: service.uri, revision: target.revision, digest }
}

async function snapshot() {
  const [web, callbacks] = await Promise.all([revision('nexo-agente'), revision('nexo-agente-callbacks')])
  if (web.digest !== callbacks.digest || !/^https:\/\/[a-z0-9-]+\.a\.run\.app$/.test(web.uri))
    throw new Error('Web y callbacks no comparten el mismo digest dev o el origen no es Cloud Run.')
  return { web, callbacks }
}

const before = await snapshot()
const started = new Date().toISOString()
const headers = { Authorization: 'Bearer ' + iapToken, 'Content-Type': 'application/json' }
async function api(path, options) {
  const res = await fetch(before.web.uri + path, { ...options, redirect: 'error',
    headers: { ...headers, ...options?.headers }, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw Object.assign(new Error('Nexo request failed'), { code: 'http_' + res.status })
  return res.json()
}

async function execute(goal) {
  let reference
  try {
    const mission = await api('/v1/missions', { method: 'POST',
      headers: { 'Idempotency-Key': randomUUID() }, body: JSON.stringify({ goal, model }) })
    if (!/^[a-f0-9]{64}$/.test(mission.id)) throw new Error('Invalid mission ID')
    reference = mission.id
    const path = '/v1/missions/' + reference
    const until = Date.now() + 95_000
    while (Date.now() < until) {
      const mission = await api(path)
      if (mission.state === 'completed' && typeof mission.result === 'string')
        return { text: mission.result, costUsd: null, reference }
      if (['failed', 'cancelled', 'waiting'].includes(mission.state)) {
        if (mission.state === 'waiting') await api(path + '/cancel', { method: 'POST', body: '{}' })
        throw Object.assign(new Error('Mission did not complete'), { code: mission.state })
      }
      await delay(3000)
    }
    await api(path + '/cancel', { method: 'POST', body: '{}' })
    throw Object.assign(new Error('Mission timed out'), { code: 'timeout' })
  } catch (error) {
    if (reference) error.reference = reference
    throw error
  }
}

async function costs(results) {
  if (JSON.stringify(await snapshot()) !== JSON.stringify(before)) throw new Error('La revisión dev cambió durante las evaluaciones.')
  // Los logs de uso llegan de forma asíncrona. Una sola consulta paginada incluye toda la muestra.
  await delay(60_000)
  const ids = results.map(item => item.reference).filter(Boolean)
  if (!ids.length) return
  const request = {
    resourceNames: ['projects/' + project + '/locations/' + region + '/buckets/nexo-agente-model-usage/views/evaluation'],
    filter: 'timestamp >= "' + started + '" AND jsonPayload.model="' + model + '" AND (' +
      ids.map(id => 'jsonPayload.mission_id="' + id + '"').join(' OR ') + ')',
    pageSize: 1000, orderBy: 'timestamp asc',
  }
  const byId = new Map()
  do {
    const { data } = await auth.request({ url: 'https://logging.googleapis.com/v2/entries:list', method: 'POST', data: request, timeout: 20_000 })
    for (const entry of data.entries ?? []) {
      const usage = entry.jsonPayload
      const cost = tokenCost(usage)
      if (cost !== null) byId.set(usage.mission_id, (byId.get(usage.mission_id) ?? 0) + cost)
    }
    request.pageToken = data.nextPageToken
  } while (request.pageToken)
  for (const result of results) result.costUsd = byId.get(result.reference) ?? null
}

const report = await run(execute, { mode: 'dev', model, digest: before.web.digest, after: costs })
for (const result of report.results) delete result.reference
console.log(JSON.stringify(report, null, 2))
if (!report.costCoverage || report.results.some(result => result.error?.startsWith('http_') || result.error === 'execution_error'))
  process.exitCode = 1
