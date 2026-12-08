// P22 · Nexo Data en el Runner: el verificador valida `nexo-data.json` solo con la bandera, y el cliente de la
// plantilla (`src/lib/data.ts`) funciona contra el backend real (acceso con código, datos, clasificar, exportar, borrar)
// y, sin servidor (vista previa), en el navegador con el mismo código.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { AppData, memoryAppStore } from '../projects/app-data.mjs'
import { createStore } from './templates/web/src/lib/store.ts'
import { executeTool } from './tools/index.ts'
import type { ToolContext } from './tools/types.ts'
import { dataManifestProblems, verifyProject } from './verify-project.ts'
import type { RunnerWorkspace } from './workspace.ts'

// El cliente importa './store' (resolución de Vite); para Node se carga una copia que apunta al archivo real.
async function loadClient() {
  const dir = await mkdtemp(join(tmpdir(), 'nexo-data-client-'))
  const source = (await readFile(new URL('./templates/web/src/lib/data.ts', import.meta.url), 'utf8'))
    .replace("from './store'", 'from ' + JSON.stringify(new URL('./templates/web/src/lib/store.ts', import.meta.url).href))
  await writeFile(join(dir, 'data.ts'), source)
  return await import(pathToFileURL(join(dir, 'data.ts')).href) as { createData(options: Record<string, unknown>): Client }
}
// La plantilla se compila con su propio tsconfig (Vite): aquí basta con la forma que se usa.
type Item = { id: string; [field: string]: unknown }
type Client = { status(): Promise<unknown>; requestCode(email: string): Promise<void>; verifyCode(email: string, code: string): Promise<void>
  list(c: string): Promise<Item[]>; create(c: string, d: Record<string, unknown>, id?: string): Promise<Item>
  update(c: string, id: string, d: Record<string, unknown>): Promise<Item>; remove(c: string, id: string): Promise<void>
  classify(text: string): Promise<unknown>; exportJson(): Promise<string>; eraseMe(): Promise<void> }
const projectModule = (name: string) => import(new URL('../projects/' + name, import.meta.url).href)

const manifest = { version: 1, collections: { gastos: {} },
  classify: { collection: 'gastos', text: 'concepto', target: 'categoria', labels: ['Comida', 'Otros'], rules: { Comida: ['menu'] } } }

test('P22: el verificador pide un nexo-data.json válido solo con Nexo Data encendida', async () => {
  const calls: unknown[] = []
  const ctx = (apps: 'on' | 'off', appsData: 'on' | 'off') => ({ apps, appsData, missionId: 'm1', signal: new AbortController().signal,
    store: { emit: async () => {}, artifact: async () => {}, claim: async () => ({ state: 'new' }), complete: async () => {} },
    project: { instructions: '', verify: async (input: unknown) => { calls.push(input); return { ok: false, problems: ['x'] } } } }) as unknown as ToolContext
  await executeTool(ctx('on', 'on'), 'artifact_save', 't1', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('on', 'off'), 'artifact_save', 't2', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('off', 'on'), 'artifact_save', 't3', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  assert.deepEqual(calls, [{ cwd: 'project', title: 'Gastos', template: 'web', app: true, data: true },
    { cwd: 'project', title: 'Gastos', template: 'web', app: true }, { cwd: 'project', title: 'Gastos', template: 'web' }])

  const files = new Map<string, string>()
  const read = { readFile: async (path: string) => { if (!files.has(path)) throw new Error('ENOENT'); return Buffer.from(files.get(path)!) } }
  assert.deepEqual(await dataManifestProblems(read, 'project'), [], 'sin manifiesto, nada que validar')
  files.set('project/nexo-data.json', JSON.stringify({ version: 1, collections: { Gastos: {} } }))
  assert.match((await dataManifestProblems(read, 'project'))[0], /^Datos: nexo-data\.json: nombre de colección no válido/)
  files.set('project/nexo-data.json', JSON.stringify(manifest))
  assert.deepEqual(await dataManifestProblems(read, 'project'), [])

  // Dentro del verificador: un manifiesto malo es un problema más de la ronda y no se entrega.
  files.set('project/nexo-data.json', '{"version":1}')
  const revisions: string[][] = []
  const workspace: RunnerWorkspace = { ...read,
    async exec(cmd) {
      const stdout = cmd.startsWith('node /opt/nexo/') ? JSON.stringify({ screenshots: { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' },
        problems: [], performance: 90, accessibility: 95 }) : cmd === 'npm test -- --test-reporter=tap' ? '# pass 1\n' : ''
      return { code: 0, stdout, stderr: '', timedOut: false }
    },
    async writeFile() {}, async uploadArtifact() { return { uri: 'gs://x/dist', artifactId: 'a1' } } }
  const result = await verifyProject(workspace, { cwd: 'project', template: 'web', title: 'Gastos', app: true, data: true,
    review: async () => [], revise: async ({ problems }) => { revisions.push(problems) } })
  assert.equal(result.ok, false)
  assert.match(revisions[0].join('\n'), /Datos: nexo-data\.json: falta "collections"/)
  const off = await verifyProject(workspace, { cwd: 'project', template: 'web', title: 'Gastos', app: true, review: async () => [], revise: async () => {} })
  assert.equal(off.ok, true, 'sin la bandera no se mira')
})

test('P22: el cliente de la plantilla entra con código y guarda en el servidor; sin servidor, en el navegador', async () => {
  const { createData } = await loadClient()
  const db = memoryAppStore()
  const data = new AppData({ db, secret: 'p22-runner-test-secret-de-32-bytes!!' })
  await data.provision({ slug: 'gastos', uid: 'ana', project: 'p', url: 'https://gastos.apps.example.org', ownerEmail: 'ana@example.com', manifest })
  const { appDataApi } = await projectModule('app-data-http.mjs')
  const { parseJson, publicSites } = await projectModule('http.mjs')
  const handler = publicSites({ appData: appDataApi({ data, parseJson }), publications: { sitesDomain: 'apps.example.org',
    site: async () => ({ prefix: 'gastos/r1/' }), publicObjects: { read: async () => undefined } } })
  // Un navegador mínimo: mismo origen, guarda la cookie y la manda.
  let cookie = ''
  const browserFetch = async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('Origin', 'https://gastos.apps.example.org')
    if (cookie) headers.set('Cookie', cookie)
    const response = await handler(new Request('https://gastos.apps.example.org' + path, { ...init, headers }))
    const set = response.headers.get('Set-Cookie')
    if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]
    return response
  }
  const client = createData({ app: 'gastos', collections: ['gastos'], fetcher: browserFetch })
  assert.deepEqual(await client.status(), { mode: 'login' })
  await client.requestCode('ana@example.com')
  const outbox = await db.list('nexo_appdata_v1/gastos/outbox') as { text: string }[]
  const code = /es (\d{6})\./.exec(outbox[0].text)![1]
  await assert.rejects(client.verifyCode('ana@example.com', '000000' === code ? '111111' : '000000'), /Código incorrecto/)
  await client.verifyCode('ana@example.com', code)
  assert.deepEqual(await client.status(), { mode: 'server', email: 'ana@example.com', labels: ['Comida', 'Otros'] })
  const item = await client.create('gastos', { concepto: 'Menú del día', importe: 12 }, 'g1')
  await client.create('gastos', { concepto: 'Menú del día', importe: 12 }, 'g1')
  assert.deepEqual((await client.list('gastos')).map(i => i.id), ['g1'])
  assert.equal((await client.update('gastos', item.id, { concepto: 'Menú', importe: 13 })).importe, 13)
  assert.deepEqual(await client.classify('Menú del día'), { label: 'Comida', source: 'rules' })
  assert.match(await client.exportJson(), /"concepto": "Menú"/)
  await client.eraseMe()
  assert.deepEqual(await client.status(), { mode: 'login' }, 'borrar mis datos cierra la sesión')

  // Vista previa: no hay `/api/` (404) ⇒ el mismo código funciona en el navegador.
  const items = new Map<string, string>()
  const store = createStore<Record<string, never[]>>({ app: 'gastos', version: 1, initial: { gastos: [] },
    storage: { getItem: k => items.get(k) ?? null, setItem: (k, v) => { items.set(k, v) }, removeItem: k => { items.delete(k) } } })
  const preview = createData({ app: 'gastos', collections: ['gastos'], store: store as never,
    fetcher: async () => new Response('{"error":{"message":"Ruta no encontrada."}}', { status: 404 }) })
  assert.deepEqual(await preview.status(), { mode: 'local', persistent: true })
  await preview.create('gastos', { concepto: 'Café' }, 'c1')
  await preview.create('gastos', { concepto: 'Café' }, 'c1')
  assert.deepEqual((await preview.list('gastos')).map(i => i.concepto), ['Café'])
  assert.equal(await preview.classify('Café'), undefined, 'en local elige la persona')
  await preview.remove('gastos', 'c1')
  assert.deepEqual(await preview.list('gastos'), [])
})
