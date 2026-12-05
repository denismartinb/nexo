import assert from 'node:assert/strict'
import test from 'node:test'
import { gkeDiagnostic } from './workspace.ts'

test('registra mensajes seguros de IAM, RBAC y admisión sin copiar el cuerpo de GKE', () => {
  const secret = 'Bearer token-ficticio-no-imprimible'
  assert.deepEqual(gkeDiagnostic({ status: 403, data: {
    error: { status: 'PERMISSION_DENIED', message: 'Missing container.clusters.connect. ' + secret },
  } }), { status: 403, reason: 'PERMISSION_DENIED', message: 'Permiso mencionado: container.clusters.connect.' })
  assert.deepEqual(gkeDiagnostic({ status: 403, data: JSON.stringify({
    reason: 'Forbidden', message: 'User "interno" cannot list resource "pods" in namespace "interno". ' + secret,
  }) }), { status: 403, reason: 'Forbidden', message: 'La respuesta menciona una denegación de autorización de Kubernetes.' })
  assert.deepEqual(gkeDiagnostic({ status: 422, data: { reason: secret, message: 'violates PodSecurity ' + secret } }),
    { status: 422, reason: null, message: 'La respuesta menciona una política de admisión.' })
  assert.deepEqual(gkeDiagnostic({ status: 500, data: secret }),
    { status: 500, reason: null, message: 'Mensaje de GKE omitido por seguridad.' })
  assert.deepEqual(gkeDiagnostic(undefined), { status: null, reason: null, message: null })
})
