import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { signApproval, verifyApproval } from './approval-signature.ts'
import { createApp } from './app.ts'
import { Audit } from './audit.ts'
import { browserUrl } from './browser.ts'
import { htmlDigest, previewHtml } from './canvas.ts'
import { loadConfig } from './config.ts'
import { allowedEntrypoint } from './entrypoint.ts'
import type { Decision, Node } from './mission.ts'
import { publicAddress } from './monitor.ts'
import { publicHttpsRedirect } from './outbound-policy.ts'
import { releaseProject } from './project-release.ts'
import { releaseSite } from './site-release.ts'
import { asUser } from './user-context.ts'

const alice = { uid: 'alice', email: 'alice@example.org' }
const bob = { uid: 'bob', email: 'bob@example.org' }
const key = 'prueba local de firma de 32 bytes'
const mission = 'a'.repeat(64)

test('las decisiones se vinculan al dueño, elección, versión y contenido aprobados', () => {
  const node: Node = { id: 'entrega', tool: 'project-release', title: 'Activar', instruction: 'Activar en privado', dependsOn: [], risks: ['publication'] }
  const decision: Decision = { id: mission + '.entrega', stepId: node.id, version: 1, expiresAt: 1, choice: 'approve', projectSha256: mission }
  decision.proof = signApproval(key, alice.uid, decision, node, alice.uid)
  assert.equal(verifyApproval(key, alice.uid, decision, node), true)
  assert.equal(verifyApproval(key, bob.uid, decision, node), false)
  assert.equal(verifyApproval(key, alice.uid, { ...decision, choice: 'reject' }, node), false)
  assert.equal(verifyApproval(key, alice.uid, { ...decision, version: 2 }, node), false)
  assert.equal(verifyApproval(key, alice.uid, decision, { ...node, instruction: 'Otra versión' }), false)
})

test('el registro de auditoría es privado, paginado y exige identidad', async () => {
  const audit = new Audit({ memoryMode: true, project: 'unused' })
  await assert.rejects(() => audit.read(10), { status: 401 })
  await asUser(alice, async () => {
    await audit.write('mission.decision', mission, 'approve')
    await audit.write('project.release', mission, 'completed', alice.uid, 'nexo', alice.uid)
    const first = await audit.read(1)
    assert.equal(first.entries.length, 1)
    const cursor = JSON.parse(Buffer.from(first.next!, 'base64url').toString())
    const second = await audit.read(1, cursor)
    assert.equal(second.next, null)
    assert.deepEqual(new Set([first.entries[0].actor, second.entries[0].actor]), new Set([alice.uid, 'nexo']))
    assert.equal([first.entries[0], second.entries[0]].find(entry => entry.actor === 'nexo')?.approvedBy, alice.uid)
  })
  assert.deepEqual(await asUser(bob, () => audit.read(10)), { entries: [], next: null })
})

test('la entrada web exige identidad antes de abrir auditoría o tramas de navegador', async () => {
  const app = createApp(loadConfig({ NEXO_STORE: 'memory', NEXO_AUTH_MODE: 'iap',
    NEXO_OWNER_IAP_AUDIENCE: 'unused', NEXO_ALLOWED_EMAILS: 'owner@example.org' }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  try {
    for (const path of ['/v1/audit', '/v1/browser/' + mission + '/frames']) {
      assert.equal((await fetch(origin + path)).status, 403)
    }
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})

test('URLs no públicas se descartan en navegador y en cada salto de imagen', () => {
  const base = new URL('https://example.org/cover.png')
  assert.equal(publicHttpsRedirect(base, '/safe.png').href, 'https://example.org/safe.png')
  for (const host of ['metadata.google.internal', '169.254.169.254', 'localhost', '127.0.0.1', '10.0.0.1', '192.168.0.1', '[::1]']) {
    const target = 'https://' + host + '/a'
    assert.equal(browserUrl.safeParse(target).success, false)
    assert.throws(() => publicHttpsRedirect(base, target))
    assert.equal(publicAddress(host), false)
  }
})

test('callbacks solo acepta sus endpoints POST y no expone APIs de usuario o worker', () => {
  const config = { NODE_ENV: 'production', NEXO_ENTRYPOINT: 'callbacks' }
  assert.throws(() => loadConfig(config), /NEXO_APPROVAL_HMAC_KEY/)
  assert.equal(loadConfig({ ...config, NEXO_APPROVAL_HMAC_KEY: key }).localAccess, false)
  assert.equal(allowedEntrypoint('callbacks', '/internal/mission', 'POST'), true)
  assert.equal(allowedEntrypoint('callbacks', '/internal/mission', 'GET'), false)
  assert.equal(allowedEntrypoint('callbacks', '/internal/claude/health', 'GET'), false)
  assert.equal(allowedEntrypoint('callbacks', '/v1/audit', 'POST'), false)
})

test('el filtro bloquea captación de credenciales y suplantación antes de abrir el almacén', async () => {
  const html = '<h1>Portal oficial</h1><p>Confirma tu contraseña.</p>'
  const input = { mission, version: 1, bucket: 'nexo-sites-test', previousGeneration: '0', sha256: htmlDigest(html) }
  const unopened = () => assert.fail('No debe intentar publicar')
  for (const content of [html, '<label><input type="password"></label>', '<iframe src="https://example.org"></iframe>']) {
    await assert.rejects(releaseProject(true, { ...input, html: content, sha256: htmlDigest(content), approved: true },
      unopened, async () => assert.fail('No debe enviar contenido bloqueado al navegador')), { status: 422 })
  }
  const revision = { title: 'Portal oficial', sections: [{ title: 'Consulta', body: 'Confirma tu contraseña.' }],
    digest: mission, author: 'modelo', createdAt: 1, checkedAt: 1, version: 1 }
  const sha256 = htmlDigest(previewHtml(revision))
  await assert.rejects(releaseSite(true, { ...input, sha256 }, {
    async read() { return { revisions: [{ ...revision, htmlDigest: sha256 }], approvals: [{
      id: 'approval', version: 1, digest: mission, destination: 'private', expiresAt: 2, result: 'approve',
    }] } },
  }, unopened), { status: 422 })
})
