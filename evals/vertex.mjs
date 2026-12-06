import { GoogleAuth } from 'google-auth-library'
import { missions } from './missions.mjs'
import { run, tokenCost } from './runner.mjs'

const project = process.env.EVAL_GCP_PROJECT
const model = 'claude-opus-5-5'
const limit = Number(process.argv[2] ?? missions.length)
if (!/^[a-z][a-z0-9-]{4,29}$/.test(project ?? '') || !Number.isInteger(limit) || limit < 1 || limit > missions.length)
  throw new Error('Configura EVAL_GCP_PROJECT y un tamaño de muestra de 1 a 30.')
const credentials = process.env.GCP_DEV19_SA_KEY ? JSON.parse(process.env.GCP_DEV19_SA_KEY) : undefined
const auth = await new GoogleAuth({ credentials, scopes: 'https://www.googleapis.com/auth/cloud-platform' }).getClient()
const url = 'https://aiplatform.googleapis.com/v1/projects/' + project + '/locations/global/publishers/anthropic/models/' + model + ':rawPredict'

const report = await run(async goal => {
  try {
    const { data } = await auth.request({ url, method: 'POST', retry: false, timeout: 90_000,
      data: { anthropic_version: 'vertex-2023-10-16', max_tokens: 1024, output_config: { effort: 'low' },
        messages: [{ role: 'user', content: goal }] } })
    return { text: data.content.filter(part => part.type === 'text').map(part => part.text).join('\n'),
      costUsd: tokenCost(data.usage) }
  } catch (error) {
    throw Object.assign(new Error('Vertex request failed'), { code: 'vertex_' + (error.response?.status ?? 'transport') })
  }
}, { mode: 'vertex', model, selected: missions.slice(0, limit) })
console.log(JSON.stringify(report, null, 2))
if (report.successes !== report.total) process.exitCode = 1
