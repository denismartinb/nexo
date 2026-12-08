// P20 · Crea la GitHub App de solo lectura de Nexo con un clic (flujo de manifiesto de GitHub) y guarda sus secretos
// directamente en Secret Manager, sin mostrarlos.
//   node scripts/github-app-manifest.mjs --web https://<host de la web de dev19> --project mov-dev19 [--name "Nexo lectura"] [--port 8765]
// Abre http://127.0.0.1:<port>/ en el navegador del mismo equipo, revisa la app y pulsa «Create GitHub App».
// Guarda: nexo-github-app-key (la clave .pem) y nexo-github-client-secret. Imprime solo lo público (ID, slug, client ID).
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

/** Manifiesto: solo lectura de contenido, metadatos y Actions; sin webhook; autorización OAuth al instalar; solo en tu cuenta. */
export function manifest({ name, web, redirect }) {
  const origin = new URL(web).origin
  if (!origin.startsWith('https://')) throw new Error('La web debe ser HTTPS.')
  return {
    name, url: origin, redirect_url: redirect, public: false,
    // Con autorización OAuth al instalar GitHub no admite Setup URL: vuelve a la Callback URL.
    callback_urls: [origin + '/v1/github/callback'], setup_on_update: true,
    request_oauth_on_install: true,
    default_permissions: { contents: 'read', metadata: 'read', actions: 'read' }, default_events: [],
  }
}

const escape = value => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export function formPage(app, state) {
  return `<!doctype html><html lang="es"><meta charset="utf-8"><title>Crear la GitHub App de Nexo</title>
<body style="font-family:system-ui;max-width:40rem;margin:3rem auto"><h1>Crear la GitHub App de Nexo</h1>
<p>Solo lectura: contenido, metadatos y GitHub Actions. Sin webhook. Instalable solo en tu cuenta.</p>
<form action="https://github.com/settings/apps/new?state=${state}" method="post">
<input type="hidden" name="manifest" value="${escape(JSON.stringify(app))}"><button type="submit">Ir a GitHub para crearla</button></form>`
}

function secret(project, name, value) {
  return new Promise((resolve, reject) => {
    const run = (args, onFail) => {
      const child = spawn('gcloud', args, { stdio: ['pipe', 'ignore', 'pipe'] })
      let err = ''
      child.stderr.on('data', d => { err += d })
      child.on('close', code => code === 0 ? resolve() : onFail(err))
      child.stdin.end(value)
    }
    run(['secrets', 'create', name, '--project', project, '--replication-policy', 'automatic', '--data-file=-'], err =>
      /already exists/i.test(err) ? run(['secrets', 'versions', 'add', name, '--project', project, '--data-file=-'], e => reject(new Error(name + ': ' + e.slice(0, 300))))
        : reject(new Error(name + ': ' + err.slice(0, 300))))
  })
}

if (import.meta.main) {
  const arg = flag => { const i = process.argv.indexOf('--' + flag); return i > 0 ? process.argv[i + 1] : undefined }
  const web = arg('web'), project = arg('project'), name = arg('name') ?? 'Nexo lectura', port = Number(arg('port') ?? 8765)
  if (!web || !project) throw new Error('Uso: --web https://<host> --project <proyecto> [--name "Nexo lectura"] [--port 8765]')
  const state = randomBytes(16).toString('hex')
  const app = manifest({ name, web, redirect: `http://127.0.0.1:${port}/hecho` })
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(formPage(app, state)); return }
    if (url.pathname !== '/hecho') { res.writeHead(404).end(); return }
    try {
      if (url.searchParams.get('state') !== state) throw new Error('Estado no válido: vuelve a empezar.')
      const code = url.searchParams.get('code')
      if (!code || !/^[\w-]{1,100}$/.test(code)) throw new Error('GitHub no devolvió el código.')
      const response = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, { method: 'POST',
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'Nexo' } })
      const created = await response.json()
      if (response.status !== 201) throw new Error('GitHub respondió ' + response.status + ': ' + String(created.message ?? '').slice(0, 200))
      await secret(project, 'nexo-github-app-key', created.pem)
      await secret(project, 'nexo-github-client-secret', created.client_secret)
      const summary = { NEXO_GITHUB_APP_ID: String(created.id), NEXO_GITHUB_APP_SLUG: created.slug, NEXO_GITHUB_CLIENT_ID: created.client_id,
        secretos: ['nexo-github-app-key → NEXO_GITHUB_APP_KEY', 'nexo-github-client-secret → NEXO_GITHUB_CLIENT_SECRET'] }
      console.log(JSON.stringify(summary, null, 2))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<p>Hecho: «${escape(created.name)}» creada y sus secretos guardados en ${escape(project)}. Ya puedes cerrar esta pestaña.</p>`)
    } catch (error) {
      console.error(String(error.message ?? error))
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' }).end('<p>No se pudo terminar; mira la terminal.</p>')
    } finally { server.close() }
  }).listen(port, '127.0.0.1', () => console.log(`Abre http://127.0.0.1:${port}/ en el navegador de este equipo.`))
}
