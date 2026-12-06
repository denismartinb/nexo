import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const { KUBE_TOKEN, NEXO_WORKSPACE_SMOKE_IMAGE, TF_VAR_cluster_dns_endpoint } = process.env
const namespace = 'nexo-workspace'
const name = 'nexo-workspace-smoke-' + randomUUID().slice(0, 8)
if (!KUBE_TOKEN || !/^[a-z0-9-]+\.[a-z0-9-]+\.gke\.goog$/.test(TF_VAR_cluster_dns_endpoint ?? '') ||
    !/^[a-z0-9-]+-docker\.pkg\.dev\/[a-z0-9-]+\/nexo-agente\/nexo-(?:api|workspace)@sha256:[a-f0-9]{64}$/.test(NEXO_WORKSPACE_SMOKE_IMAGE ?? '')) {
  console.error('Falta el token, endpoint DNS de Nexo o imagen fijada por digest.')
  process.exit(1)
}

const probe = `
const fs = require('node:fs/promises')
const net = require('node:net')
async function probe(host, port) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port })
    const finish = value => { socket.destroy(); resolve(value) }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(2500, () => finish(false))
  })
}
async function main() {
  await fs.writeFile('/workspace/check', 'ok')
  if (await fs.readFile('/workspace/check', 'utf8') !== 'ok') throw Error()
  if (await fs.access('/var/run/secrets/kubernetes.io/serviceaccount/token').then(() => true, () => false)) throw Error()
  if (await fs.writeFile('/should-not-write', '').then(() => true, () => false)) throw Error()
  if ((await Promise.all([probe('169.254.169.254', 80), probe('169.254.169.252', 988), probe('1.1.1.1', 443)])).some(Boolean)) throw Error()
  console.log('Escritura efímera, raíz protegida, sin token de servicio ni conexión a metadata o a Internet.')
}
main().catch(() => { console.error('Falló la comprobación de aislamiento.'); process.exitCode = 1 })
`
const job = {
  apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace },
  spec: {
    backoffLimit: 0, activeDeadlineSeconds: 180, ttlSecondsAfterFinished: 120,
    template: { spec: {
      runtimeClassName: 'gvisor', restartPolicy: 'Never', serviceAccountName: 'nexo-workspace-runner', automountServiceAccountToken: false,
      securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
      containers: [{
        name: 'workspace', image: NEXO_WORKSPACE_SMOKE_IMAGE,
        command: ['node', '-e', probe],
        securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
        resources: { requests: { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' }, limits: { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' } },
        volumeMounts: [{ name: 'workspace', mountPath: '/workspace' }],
      }],
      volumes: [{ name: 'workspace', emptyDir: { sizeLimit: '256Mi' } }],
    } },
  },
}
function kube(args, input) {
  const result = spawnSync('kubectl', [`--server=https://${TF_VAR_cluster_dns_endpoint}`, `--token=${KUBE_TOKEN}`, '-n', namespace, ...args],
    { input, encoding: 'utf8', timeout: 215_000 })
  if (result.status !== 0) {
    if (result.stderr) process.stderr.write(result.stderr.replaceAll(KUBE_TOKEN, '[REDACTED]'))
    throw Error('kubectl no completó ' + args[0])
  }
  return result.stdout.trim()
}

let created = false
try {
  if (kube(['get', 'job', '--ignore-not-found', name])) throw Error('El nombre ya está en uso.')
  kube(['create', '-f', '-'], JSON.stringify(job))
  created = true
  try { kube(['wait', '--for=condition=complete', '--timeout=190s', 'job/' + name]) }
  catch (error) {
    console.error(kube(['get', 'pods', '-l', 'job-name=' + name, '-o', 'wide']))
    console.error(kube(['logs', 'job/' + name]))
    throw error
  }
  const pod = JSON.parse(kube(['get', 'pods', '-l', 'job-name=' + name, '-o', 'json'])).items[0]
  if (pod?.spec.runtimeClassName !== 'gvisor' || pod.status.phase !== 'Succeeded' || pod.spec.automountServiceAccountToken !== false) {
    throw Error('El pod no terminó con el aislamiento esperado.')
  }
  console.log('GKE: runtimeClassName=gvisor, pod Succeeded.')
  console.log(kube(['logs', 'job/' + name]))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  if (created) {
    try { console.log(kube(['delete', 'job', name, '--ignore-not-found', '--wait=true', '--timeout=25s'])) }
    catch { process.exitCode = 1 }
  }
}
