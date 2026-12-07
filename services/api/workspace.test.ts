import assert from 'node:assert/strict'
import test from 'node:test'
import { gkeDiagnostic, Workspace, workspaceJob } from './workspace.ts'

test('workspace admite ambos repositorios fijados por digest y usa el namespace configurado', () => {
  const endpoint = 'cluster.europe-west1.gke.goog'
  const image = (repo: string) => 'europe-west1-docker.pkg.dev/mov-dev19/' + repo + '/nexo-workspace@sha256:' + 'a'.repeat(64)
  const files = { 'src/App.jsx': 'export default () => null', 'test/app.test.js': '// test' }
  assert.equal(new Workspace(endpoint, image('nexo')).available, true)
  assert.equal(workspaceJob('build', image('nexo'), files).metadata.namespace, 'nexo-workspace')
  assert.equal(new Workspace(endpoint, image('nexo-agente'), 'nexo-agente-workspace').available, true)
  const job = workspaceJob('build', image('nexo-agente'), files, undefined, 'nexo-agente-workspace')
  assert.equal(job.metadata.namespace, 'nexo-agente-workspace')
  assert.equal(job.spec.template.spec.serviceAccountName, 'nexo-agente-workspace-runner')
  assert.equal(new Workspace(endpoint, image('nexo'), 'nexo').available, false)
  assert.equal(new Workspace(endpoint, image('nexo'), '../nexo-agente-workspace').available, false)
  assert.equal(new Workspace(endpoint, image('other'), 'nexo-agente-workspace').available, false)
  assert.equal(new Workspace(endpoint, image('nexo').replace('mov-dev19', 'other-project')).available, false)
  assert.equal(new Workspace(endpoint, image('nexo').replace('europe-west1', 'europe-west4')).available, false)
})

test('registra mensajes seguros de IAM, RBAC y admisión sin copiar el cuerpo de GKE', () => {
  const secret = 'Bearer token-ficticio-no-imprimible'
  assert.deepEqual(gkeDiagnostic({ status: 403, data: {
    error: { status: 'PERMISSION_DENIED', message: 'Missing container.clusters.connect. ' + secret },
  } }), { status: 403, reason: 'PERMISSION_DENIED', message: 'Permiso mencionado: container.clusters.connect.' })
  assert.deepEqual(gkeDiagnostic({ status: 403, data: JSON.stringify({
    reason: 'Forbidden', message: 'User "interno" cannot list resource "pods" in namespace "interno". ' + secret,
  }) }), { status: 403, reason: 'Forbidden', message: 'La respuesta menciona una denegación de autorización de Kubernetes.',
    details: { authorization: 'rbac', target: null } })
  assert.deepEqual(gkeDiagnostic({ status: 422, data: { reason: secret, message: 'violates PodSecurity ' + secret } }),
    { status: 422, reason: null, message: 'La respuesta menciona una política de admisión.',
      details: { authorization: 'admission', target: null } })
  assert.deepEqual(gkeDiagnostic({ status: 500, data: secret }),
    { status: 500, reason: null, message: 'Mensaje de GKE omitido por seguridad.' })
  assert.deepEqual(gkeDiagnostic(undefined), { status: null, reason: null, message: null })
})

test('distingue el sujeto RBAC de un rechazo de admisión sin copiar nombres ni causas del Job', () => {
  const hidden = 'Bearer token-ficticio-no-imprimible'
  const diag = (message: string) => gkeDiagnostic({ status: 403, data: { kind: 'Status', reason: 'Forbidden', message,
    details: { group: 'batch', kind: 'jobs', name: hidden, causes: [{ message: hidden }] },
  } })
  for (const [user, principal] of [
    ['system:anonymous', 'anonymous'], ['nexo-api@mov-dev19.iam.gserviceaccount.com', 'expected'],
    ['123456789000000000000', 'numeric'], [hidden, 'other'],
  ]) {
    const result = diag(`jobs.batch is forbidden: User "${user}" cannot create resource "jobs" in API group "batch" in the namespace "nexo-workspace"`)
    assert.deepEqual(result.details, { authorization: 'rbac', target: 'batch/jobs', verb: 'create', namespace: 'nexo-workspace', principal })
    assert.ok(!JSON.stringify(result).includes(hidden))
  }
  const result = diag('ValidatingAdmissionPolicy denied: Solo se permite el runner fijado por digest ' + hidden)
  assert.deepEqual(result.details, { authorization: 'admission', target: 'batch/jobs', admissionCheck: 'runner' })
  assert.ok(!JSON.stringify(result).includes(hidden))
})
