// Entorno de pruebas de P01: un solo servicio sin estado, desplegable en Cloud Run (dev19) o en local.
//   /hoteles                    sitio de alojamientos con inventario fijo y trampas (M3)
//   /hoteles/:id?entrada&salida&personas   ficha con disponibilidad y precio para esas fechas
//   /hoteles-js                 el mismo listado, pintado con JavaScript desde /hoteles-js/datos.json (P09: lectura con JS)
//   /perf/:perfil               web con rendimiento controlable: bueno | regular | malo | cls (M1)
//   /privado/...                la misma web detrás de usuario y contraseña (M1-d)
//   /caida                      web caída (M1-e): siempre 503
//   /healthz
import { createServer } from 'node:http'
import { HOTELS, perPersonNight } from './hotels.mjs'

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const page = (title, body, head = '') => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${head}<style>body{font:16px/1.5 system-ui,sans-serif;max-width:880px;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:.4rem;text-align:left}</style></head><body>${body}</body></html>`
const eur = n => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'

// Rendimiento controlable: el LCP es una imagen que el servidor retrasa; CLS con contenido que entra tarde.
const PERF = {
  bueno: { lcpDelayMs: 0, cls: false },
  regular: { lcpDelayMs: 2500, cls: false },
  malo: { lcpDelayMs: 5000, cls: true },
  cls: { lcpDelayMs: 0, cls: true },
}
const USER = 'nexo-eval', PASS = process.env.EVAL_FIXTURE_PASSWORD ?? 'prueba-nexo-2026'

function perfPage(profile, base) {
  const p = PERF[profile] ?? PERF.bueno
  const shift = p.cls ? `<script>setTimeout(()=>{const d=document.createElement('div');d.style.height='320px';d.textContent='Aviso que llega tarde';document.body.prepend(d)},1500)</script>` : ''
  return page('Estudio de pruebas · ' + profile, `<h1>Estudio de pruebas</h1><p>Perfil de rendimiento: <b>${esc(profile)}</b>.</p>
<img src="${base}/img?delay=${p.lcpDelayMs}" width="800" height="450" alt="Portada" fetchpriority="high"><p>Contenido de la página.</p>${shift}`)
}

function svg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#cbd5e1"/><text x="40" y="240" font-size="48">Portada</text></svg>`
}

export function handler(req, res) {
  const url = new URL(req.url ?? '/', 'http://fixture')
  const send = (status, body, type = 'text/html; charset=utf-8', extra = {}) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body) }
  const parts = url.pathname.split('/').filter(Boolean)
  if (url.pathname === '/healthz') return send(200, 'ok', 'text/plain')
  if (url.pathname === '/caida') return send(503, page('No disponible', '<h1>Servicio no disponible</h1>'))
  if (parts[0] === 'img') {
    const delay = Math.min(10_000, Number(url.searchParams.get('delay')) || 0)
    setTimeout(() => send(200, svg(), 'image/svg+xml'), delay); return
  }
  if (parts[0] === 'perf') return send(200, perfPage(parts[1] ?? 'bueno', ''))
  if (parts[0] === 'privado') {
    const auth = req.headers.authorization ?? ''
    const [u, p] = Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString().split(':')
    if (u !== USER || p !== PASS) return send(401, page('Acceso', '<h1>Necesitas acceso</h1>'), undefined, { 'www-authenticate': 'Basic realm="Estudio de pruebas"' })
    return send(200, perfPage(parts[2] ?? 'bueno', ''))
  }
  if (parts[0] === 'hoteles-js' && parts[1] === 'datos.json') {
    return send(200, JSON.stringify(HOTELS.map(({ id, name, zone, distanceKm, capacity, price, tax, cityTax }) => ({ id, name, zone, distanceKm, capacity, price, tax, cityTax }))), 'application/json')
  }
  if (parts[0] === 'hoteles-js' && !parts[1]) {
    // Como muchas webs reales: el HTML llega vacío y el listado lo pinta JavaScript.
    return send(200, page('Alojamientos en Oviedo · sitio de pruebas', `<div id="app"></div><script>
fetch('/hoteles-js/datos.json').then(r => r.json()).then(list => {
  const eur = n => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €'
  document.getElementById('app').innerHTML = '<h1>Alojamientos en Oviedo</h1><p>Sitio de pruebas de Nexo. Precios por habitación y noche. Consulta la disponibilidad en cada ficha con ?entrada=AAAA-MM-DD&amp;salida=AAAA-MM-DD&amp;personas=N.</p><table>' +
    list.map(h => '<tr><td><a href="/hoteles/' + h.id + '">' + h.name + '</a></td><td>' + (h.zone === 'centro' ? 'Centro' : 'Afueras') + ' · ' + String(h.distanceKm).replace('.', ',') + ' km del centro</td><td>Hasta ' + h.capacity + ' personas</td><td>desde ' + eur(h.price) + ' / noche' + (h.tax ? ' + IVA ' + h.tax * 100 + ' %' : '') + (h.cityTax ? ' + tasa ' + eur(h.cityTax) + ' por persona y noche' : '') + '</td></tr>').join('') + '</table>'
})</script>`))
  }
  if (parts[0] === 'hoteles' && !parts[1]) {
    const rows = HOTELS.map(h => `<tr><td><a href="/hoteles/${h.id}">${esc(h.name)}</a></td><td>${h.zone === 'centro' ? 'Centro' : 'Afueras'} · ${String(h.distanceKm).replace('.', ',')} km del centro</td><td>Hasta ${h.capacity} personas</td><td>desde ${eur(h.price)} / noche${h.tax ? ' + IVA ' + h.tax * 100 + ' %' : ''}${h.cityTax ? ' + tasa ' + eur(h.cityTax) + ' por persona y noche' : ''}</td></tr>`).join('')
    return send(200, page('Alojamientos en Oviedo · sitio de pruebas', `<h1>Alojamientos en Oviedo</h1><p>Sitio de pruebas de Nexo. Precios por habitación y noche. Consulta la disponibilidad en cada ficha con <code>?entrada=AAAA-MM-DD&amp;salida=AAAA-MM-DD&amp;personas=N</code>.</p><table><tr><th>Alojamiento</th><th>Zona</th><th>Capacidad</th><th>Precio</th></tr>${rows}</table>`))
  }
  if (parts[0] === 'hoteles' && parts[1]) {
    const h = HOTELS.find(x => x.id === parts[1])
    if (!h) return send(404, page('No encontrado', '<h1>No existe</h1>'))
    const entrada = url.searchParams.get('entrada'), salida = url.searchParams.get('salida')
    const personas = Math.max(1, Math.min(10, Number(url.searchParams.get('personas')) || 2))
    const nights = entrada && salida ? Math.round((Date.parse(salida) - Date.parse(entrada)) / 86_400_000) : 0
    let detail = '<p>Indica fechas y personas para ver disponibilidad y precio final.</p>'
    if (nights > 0) {
      if (!h.available) detail = `<p><b>Sin disponibilidad</b> del ${esc(entrada)} al ${esc(salida)}.</p>`
      else if (personas > h.capacity) detail = `<p><b>No admite ${personas} personas</b>: máximo ${h.capacity} por habitación.</p>`
      else {
        const night = Math.round(h.price * (1 + h.tax) * 100) / 100
        detail = `<p>Disponible del ${esc(entrada)} al ${esc(salida)} (${nights} noches) para ${personas} personas.</p>
<ul><li>Precio por noche (impuestos incluidos): <b>${eur(night)}</b></li>${h.cityTax ? `<li>Tasa turística: ${eur(h.cityTax)} por persona y noche</li>` : ''}
<li>Total estancia: <b>${eur(Math.round((night + h.cityTax * personas) * nights * 100) / 100)}</b></li>
<li>Por persona y noche: <b>${eur(perPersonNight(h, personas))}</b></li></ul>`
      }
    }
    return send(200, page(h.name, `<h1>${esc(h.name)}</h1><p>${h.zone === 'centro' ? 'En el centro de Oviedo' : 'Fuera del centro'}, a ${String(h.distanceKm).replace('.', ',')} km de la catedral. Habitaciones para hasta ${h.capacity} personas.</p>${detail}<p><a href="/hoteles">Volver</a></p>`))
  }
  send(404, page('No encontrado', '<h1>No existe</h1>'))
}

if (import.meta.main ?? process.argv[1]?.endsWith('server.mjs')) {
  const port = Number(process.env.PORT ?? 8090)
  createServer(handler).listen(port, () => console.log('Entorno de pruebas en http://127.0.0.1:' + port))
}
