import { readFile } from 'node:fs/promises'
import { request } from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'
import { Rejected, reportBrowserFailure } from './network.mjs'

const env = process.env
const tokenDir = '/var/run/secrets/kubernetes.io/serviceaccount/'
async function kube(path, data) {
  const [token, ca] = await Promise.all([readFile(tokenDir + 'token', 'utf8'), readFile(tokenDir + 'ca.crt')])
  const payload = data && JSON.stringify(data)
  return new Promise((resolve, reject) => {
    const req = request('https://kubernetes.default.svc' + path, { method: payload ? 'POST' : 'GET', ca,
      signal: AbortSignal.timeout(5000), headers: { authorization: 'Bearer ' + token,
        ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) },
    }, res => {
      let raw = ''
      res.setEncoding('utf8').on('data', piece => { raw += piece }).on('error', reject).on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(raw) }) } catch (error) { reject(error) }
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
}

export function job(id, uid, options = env) {
  const name = 'browser-' + id.slice(0, 48)
  const labels = { 'app.kubernetes.io/name': 'nexo-agente-browser-session', 'nexo-session': name }
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name, labels },
    spec: { backoffLimit: 0, ttlSecondsAfterFinished: 60, activeDeadlineSeconds: 14_400,
      template: { metadata: { labels }, spec: {
        restartPolicy: 'Never', runtimeClassName: 'gvisor', serviceAccountName: 'nexo-agente-browser-session',
        automountServiceAccountToken: false,
        securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000,
          seccompProfile: { type: 'RuntimeDefault' } },
        containers: [{ name: 'browser', image: options.NEXO_BROWSER_IMAGE, command: ['node', 'full-server.mjs'],
          resources: { requests: { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' },
            limits: { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' } },
          securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
          readinessProbe: { httpGet: { path: '/health', port: 8080 } },
          env: Object.entries({ NEXO_BROWSER_MODE: 'session', NEXO_BROWSER_SESSION: id, NEXO_BROWSER_UID: uid,
            NEXO_BROWSER_BUCKET: options.NEXO_BROWSER_BUCKET, NEXO_BROWSER_KMS_RING: options.NEXO_BROWSER_KMS_RING,
            GOOGLE_APPLICATION_CREDENTIALS: '/var/run/nexo-browser-wif/adc.json',
            NEXO_BROWSER_BLOCKED: options.NEXO_BROWSER_BLOCKED ?? '' }).map(([name, value]) => ({ name, value })),
          volumeMounts: [{ name: 'tmp', mountPath: '/tmp' }, { name: 'work', mountPath: '/work' },
            { name: 'identity', mountPath: '/var/run/nexo-browser-identity', readOnly: true },
            { name: 'wif-config', mountPath: '/var/run/nexo-browser-wif', readOnly: true }],
        }],
        volumes: [{ name: 'tmp', emptyDir: { sizeLimit: '512Mi' } }, { name: 'work', emptyDir: { sizeLimit: '512Mi' } },
          { name: 'identity', projected: { defaultMode: 288, sources: [{ serviceAccountToken: {
            path: 'token', audience: options.NEXO_BROWSER_WIF_AUDIENCE, expirationSeconds: 3600,
          } }] } },
          { name: 'wif-config', configMap: { name: 'nexo-agente-browser-wif' } }],
      } },
    },
  }
}

export async function proxyJob(id, endpoint, data, { kubeRequest = kube, fetchPod = fetch } = {}) {
  const namespace = env.NEXO_BROWSER_NAMESPACE
  const name = 'browser-' + id.slice(0, 48)
  let category = 'proxy_kube'
  try {
    if (endpoint === 'open') {
      const created = await kubeRequest('/apis/batch/v1/namespaces/' + namespace + '/jobs', job(id, data.uid))
      if (![201, 409].includes(created.status)) throw new Rejected(503, 'No se pudo preparar la sesión.')
    }
    const deadline = Date.now() + (endpoint === 'open' ? 16_000 : 1)
    do {
      const pods = await kubeRequest('/api/v1/namespaces/' + namespace + '/pods?labelSelector=nexo-session%3D' + name)
      if (pods.status !== 200) throw new Rejected(503, 'No se pudo consultar la sesión.')
      const pod = pods.data.items.find(item => item.status?.conditions?.some(c => c.type === 'Ready' && c.status === 'True'))
      if (pod && /^\d+(?:\.\d+){3}$/.test(pod.status.podIP)) {
        category = 'proxy_pod'
        const timeout = endpoint === 'control' && data?.action?.kind === 'submit_credential' ? 30_000 : 16_000
        const response = await fetchPod('http://' + pod.status.podIP + ':8080/operations/' + id + '/' + endpoint, {
          method: data === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
          ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
        })
        const result = { status: response.status, data: await response.json() }
        if (result.status >= 500) reportBrowserFailure('preflight', { status: result.status }, 'proxy_upstream')
        return result
      }
      if (endpoint === 'open') await delay(700)
    } while (Date.now() < deadline)
  } catch (error) {
    reportBrowserFailure('preflight', error, category)
    throw error
  }
  if (endpoint === 'open') throw new Rejected(425, 'El navegador todavía se está preparando.')
  throw new Rejected(404, 'Sesión de navegador inexistente.')
}
