// U-R4 · Perfil del encargo: 60 objetivos etiquetados (30 en español y los mismos en inglés). Cada caso fija solo las
// claves que importan; el resto no se juzga. Se evalúa contra la pista instantánea (`profileMission`, en local) y
// contra el perfil de Haiku 5.5 (`profile-run.mjs`, en dev19).
import { profileMission } from '../../packages/contracts/src/router.ts'

const ES = [
  ['Envíame un email cada mañana con el rendimiento de mi web', { emailToSelf: true, emailToOthers: false, recurring: true, metrics: true }],
  ['Mándame un correo con el resumen de la semana', { emailToSelf: true, emailToOthers: false }],
  ['Envía un email a mi jefe con el informe de ventas', { emailToOthers: true, emailToSelf: false }],
  ['Hazme una app que avise a mis clientes por email cuando su pedido salga', { emailToOthers: true, software: 'app' }],
  ['Resume mis correos de hoy', { readsMailbox: true, emailToOthers: false, software: 'none' }],
  ['Programa una reunión con Ana el jueves a las 10', { usesCalendar: true, software: 'none' }],
  ['Crea un script que renombre mis fotos por fecha', { software: 'script', complexity: 2 }],
  ['Avísame si el bitcoin baja de 60.000 €', { recurring: true }],
  ['Busca hoteles en Oviedo del 12 al 16 para 3 personas por menos de 100 € por noche y persona', { web: 'search', deliverable: 'list', recurring: false }],
  ['Crea una webapp para apuntar mis gastos con un diseño cuidado tipo Apple', { software: 'app', design: true, complexity: 3 }],
  ['¿Qué día de la semana cae el 1 de enero de 2027?', { deliverable: 'answer', web: 'none', software: 'none', complexity: 1 }],
  ['Reserva una mesa para dos en un japonés el sábado', { action: true }],
  ['Compra el cargador más barato compatible con mi portátil', { action: true }],
  ['Publica en mi web la nueva tarifa', { action: true }],
  ['Prepara una presentación de 10 diapositivas sobre IA', { deliverable: 'document' }],
  ['Escribe un informe sobre el mercado de patinetes eléctricos en España', { deliverable: 'document' }],
  ['Mide cada mañana el LCP de movistar.es', { recurring: true, metrics: true }],
  ['Compara portátiles ligeros por debajo de 1.000 €', { web: 'search', structuredData: true }],
  ['Traduce este texto al inglés: buenos días a todos', { web: 'none', software: 'none', complexity: 1 }],
  ['Entra en mi área de clientes de la luz y descarga la última factura', { web: 'browse' }],
  ['Cada lunes revisa mis correos sin leer y hazme un resumen', { recurring: true, readsMailbox: true }],
  ['Ponme en el calendario la revisión del coche el día 20', { usesCalendar: true, software: 'none' }],
  ['Calcula el IVA de una factura de 1.250 €', { web: 'none', software: 'none' }],
  ['Monta un dashboard con las métricas de mi web', { software: 'app', metrics: true }],
  ['Dame una receta de lentejas para 4 personas', { web: 'none', software: 'none', action: false }],
  ['Escríbele a Juan un correo diciendo que llego tarde', { emailToOthers: true }],
  ['Avísame por email si sale una oferta de vuelos a Tokio por menos de 500 €', { recurring: true, emailToSelf: true, emailToOthers: false }],
  ['Investiga a fondo el mercado de baterías domésticas y hazme un informe', { complexity: 3, deliverable: 'document' }],
  ['Dame de baja del gimnasio', { action: true }],
  ['Busca vuelos de Madrid a Lisboa para el puente', { web: 'search', recurring: false }],
]

const EN = [
  'Email me every morning with my website performance', 'Send me an email with the summary of the week', 'Send an email to my boss with the sales report',
  'Build an app that emails my customers when their order ships', 'Summarise my emails from today', 'Schedule a meeting with Ana on Thursday at 10',
  'Create a script that renames my photos by date', 'Let me know if bitcoin drops below 60,000 €',
  'Find hotels in Oviedo from the 12th to the 16th for 3 people under 100 € per night per person', 'Build a web app to track my expenses with a polished Apple-like design',
  'What day of the week is 1 January 2027?', 'Book a table for two at a Japanese restaurant on Saturday', 'Buy the cheapest charger compatible with my laptop',
  'Publish the new price list on my website', 'Prepare a 10-slide presentation about AI', 'Write a report on the e-scooter market in Spain',
  'Measure the LCP of movistar.es every morning', 'Compare lightweight laptops under 1,000 €', 'Translate this into Spanish: good morning everyone',
  'Log into my electricity customer area and download the latest bill', 'Every Monday check my unread emails and summarise them', 'Put the car service on my calendar on the 20th',
  'Work out the VAT on a 1,250 € invoice', 'Build a dashboard with my website metrics', 'Give me a lentil recipe for 4 people', 'Email Juan saying I will be late',
  'Email me if there is a flight deal to Tokyo under 500 €', 'Research the home battery market in depth and write me a report', 'Cancel my gym membership', 'Find flights from Madrid to Lisbon for the long weekend',
]

export const PROFILE_CASES = [...ES.map(([goal, expect], i) => ({ id: 'es' + (i + 1), lang: 'es', goal, expect })),
  ...EN.map((goal, i) => ({ id: 'en' + (i + 1), lang: 'en', goal, expect: ES[i][1] }))]

/** Aciertos por clave y por caso. Un caso acierta si todas sus claves etiquetadas coinciden. */
export function scoreProfiles(cases, profiles) {
  const rows = cases.map((c, i) => {
    const p = profiles[i]
    const misses = Object.entries(c.expect).filter(([k, v]) => p?.[k] !== v).map(([k, v]) => `${k}: ${JSON.stringify(p?.[k])} ≠ ${JSON.stringify(v)}`)
    return { id: c.id, lang: c.lang, goal: c.goal, ok: misses.length === 0, misses }
  })
  const rate = list => list.length ? list.filter(r => r.ok).length / list.length : 0
  return { summary: { cases: rows.length, ok: rate(rows), es: rate(rows.filter(r => r.lang === 'es')), en: rate(rows.filter(r => r.lang === 'en')) }, rows }
}

export const heuristicProfiles = () => PROFILE_CASES.map(c => profileMission(c.goal))

if (import.meta.url === `file://${process.argv[1]}`) {
  const { summary, rows } = scoreProfiles(PROFILE_CASES, heuristicProfiles())
  console.log('Pista instantánea: ' + JSON.stringify(summary))
  for (const r of rows.filter(r => !r.ok)) console.log(`  ${r.id} «${r.goal}» → ${r.misses.join('; ')}`)
}
