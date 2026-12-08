// U-R2 · Conjunto etiquetado del enrutador (P14). Texto + misiones abiertas → decisión esperada.
// Métricas del plan: fusiones erróneas ≤ 1 % (seguir en una misión que no es), continuaciones acertadas ≥ 80 %,
// preguntas ≤ 15 %. Se mide con y sin embeddings (los de aquí son de bolsa de palabras: una aproximación; los
// reales de Vertex se miden en dev19).
//
// Cada caso: { id, text, candidates, now, expect: { kind: 'continue'|'routine_edit'|'answer_pending'|'new', id? }, lenient? }
// `lenient`: la etiqueta es la buena, pero preguntar o empezar de nuevo también es aceptable (dudoso de verdad).
import { createHash } from 'node:crypto'
import { matchMission } from '../../packages/contracts/src/router.ts'

const H = 3_600_000, D = 24 * H
export const NOW = Date.parse('2026-12-08T10:00:00Z')

const TOPICS = [
  { key: 'oviedo', goal: 'Busca hoteles en el centro de Oviedo del 12 al 16 de diciembre para 3 personas por menos de 100 € por noche y persona', title: 'Hoteles en Oviedo',
    follow: ['Y si somos 4?', '¿Alguno de los hoteles de Oviedo con parking?', 'Mejor los hoteles del 13 al 16', 'Quita los hostales de la lista de hoteles', '¿Cuál de esos hoteles tiene mejor valoración?', 'Los hoteles de Oviedo, ¿alguno con desayuno?', 'Sube el máximo de los hoteles a 120 €'],
    en: 'What about the Oviedo hotels for 4 people?', ca: "I si som 4 als hotels d'Oviedo?" },
  { key: 'gastos', goal: 'Crea una webapp para apuntar mis gastos con un diseño cuidado tipo Apple', title: 'Webapp de gastos',
    follow: ['Añade una categoría de transporte a la app de gastos', 'Que la webapp de gastos exporte a CSV', 'Cambia el color de la app de gastos a verde', 'También un gráfico mensual de los gastos', 'La app de gastos no guarda al recargar', 'Pon modo oscuro en la webapp de gastos'],
    en: 'Add a transport category to the expenses app', ca: "Afegeix una categoria de transport a l'app de despeses" },
  { key: 'lisboa', goal: 'Busca vuelos de Madrid a Lisboa para el puente de diciembre por menos de 150 €', title: 'Vuelos a Lisboa',
    follow: ['¿Y los vuelos a Lisboa por la tarde?', 'Solo vuelos directos a Lisboa', 'Y si volvemos el lunes de Lisboa?', '¿Cuánto cuesta facturar maleta en esos vuelos?', 'Busca los vuelos a Lisboa con Iberia', 'Esos vuelos a Lisboa, ¿cuál sale antes?'],
    en: 'Only direct flights to Lisbon please', ca: 'Només vols directes a Lisboa' },
  { key: 'lentejas', goal: 'Dame una receta de lentejas para 4 personas', title: 'Receta de lentejas',
    follow: ['¿Y las lentejas sin chorizo?', 'Haz la receta de lentejas vegetariana', '¿Cuánto tiempo tardan las lentejas en olla exprés?', 'La receta de lentejas para 6 personas', 'Esas lentejas, ¿se pueden congelar?'],
    en: 'Make the lentil recipe vegetarian', ca: 'Fes la recepta de llenties vegetariana' },
  { key: 'portatil', goal: 'Compara portátiles ligeros por debajo de 1.000 €', title: 'Portátiles ligeros',
    follow: ['¿Y portátiles ligeros con 16 GB de RAM?', 'Quita los portátiles de más de 1,3 kg', '¿Cuál de esos portátiles tiene mejor batería?', 'Portátiles ligeros con pantalla de 14 pulgadas', 'Esos portátiles, ¿alguno con teclado español?'],
    en: 'Which of those laptops has the best battery?', ca: 'Quin d’aquests portàtils té millor bateria?' },
  { key: 'cv', goal: 'Revisa mi currículum y mejóralo para un puesto de product manager', title: 'Currículum de producto',
    follow: ['Haz el currículum más corto', 'Traduce el currículum al inglés', 'Destaca más la experiencia en el currículum', 'Pon el currículum de producto en una página', 'Esos cambios del currículum, ¿en PDF?'],
    en: 'Translate the resume into English', ca: 'Tradueix el currículum a l’anglès' },
  { key: 'presentacion', goal: 'Prepara una presentación de 10 diapositivas sobre IA en telecomunicaciones', title: 'Presentación IA telecom',
    follow: ['Añade a la presentación una diapositiva de costes', 'Cambia el título de la portada de la presentación', 'Haz la presentación de IA más visual', 'La presentación de IA en telecomunicaciones, en inglés', 'Esas diapositivas, ¿con notas del orador?'],
    en: 'Add a cost slide to the presentation', ca: 'Afegeix una diapositiva de costos a la presentació' },
  { key: 'nexo', goal: 'Revisa los tests que fallan en el repo denismartinb/nexo', title: 'Tests de nexo',
    follow: ['¿Y los tests del runner en denismartinb/nexo?', 'Abre un issue en denismartinb/nexo con el fallo', 'Arregla el test que falla en nexo', 'Los tests de nexo que fallan, ¿son del runner?', 'Esos tests de denismartinb/nexo, ¿desde cuándo fallan?'],
    en: 'Open an issue in denismartinb/nexo for the failing test', ca: 'Obre una incidència a denismartinb/nexo amb el test que falla' },
  { key: 'regalo', goal: 'Ideas de regalo para mi madre, le gusta la jardinería, hasta 50 €', title: 'Regalo para mamá',
    follow: ['Algún regalo de jardinería más barato', '¿Y algún libro de jardinería para mi madre?', 'Mejor un regalo que llegue antes del viernes', 'Ideas de regalo de jardinería para mamá con envío gratis', 'Esos regalos, ¿alguno hecho a mano?'],
    en: 'A cheaper gardening gift for my mother', ca: 'Un regal de jardineria més barat per a la mare' },
  { key: 'chamberi', goal: 'Busca pisos de alquiler en Chamberí de 2 habitaciones por menos de 1.400 €', title: 'Pisos en Chamberí',
    follow: ['Que los pisos de Chamberí tengan ascensor', 'Amplía la búsqueda de pisos a Arapiles', '¿Algún piso de alquiler con terraza?', 'Pisos de alquiler en Chamberí amueblados', 'Esos pisos de Chamberí, ¿admiten mascotas?'],
    en: 'Only Chamberí flats with a lift', ca: 'Només pisos de Chamberí amb ascensor' },
]

const ROUTINES = [
  { key: 'rendimiento', goal: 'Mide cada mañana a las 8 el rendimiento de movistar.es y envíame un email con las métricas', title: 'Informe de rendimiento de movistar.es',
    edit: ['Cambia la hora del informe de rendimiento a las 7', 'Pausa el informe de rendimiento de movistar.es', 'Añade el CLS al informe de rendimiento', 'Que el informe de movistar.es sea semanal'],
    en: 'Move the movistar.es performance report to 7am', ca: "Canvia l'hora de l'informe de rendiment a les 7" },
  { key: 'bitcoin', goal: 'Avísame si el bitcoin baja de 60.000 €', title: 'Aviso de bitcoin',
    edit: ['Cambia el aviso del bitcoin a 55.000 €', 'Deja de avisarme del bitcoin', 'Comprueba el precio del bitcoin cada hora'],
    en: 'Stop the bitcoin alert', ca: "Atura l'avís del bitcoin" },
]

// Nuevos de verdad. Varios se parecen a una misión abierta (misma clase de cosa, otro sujeto): son la trampa.
const NEW = [
  '¿Qué tiempo hará mañana en Bilbao?', "Traduce 'buenos días' al japonés", 'Escribe un poema corto para un cumpleaños', 'Calcula el IVA de una factura de 1.250 €',
  'Busca restaurantes japoneses en Valencia', 'Resume este artículo https://blog.example/ia', 'Hazme un script que renombre fotos por fecha', '¿Cuántos días faltan para Navidad?',
  'Busca vuelos a Roma para enero', 'Crea una web para mi tienda de cerámica', 'Recomiéndame una serie de ciencia ficción', 'Planifica una ruta en bici por Asturias',
  'Explícame qué es un ETF', 'Compara seguros de coche a todo riesgo', 'Busca hoteles en Sevilla para febrero', 'Hazme otra webapp para controlar mis horas de trabajo',
  'Mide una vez el rendimiento de elcorteingles.es', 'Dame una receta de pollo al curry', 'Busca vuelos de Madrid a Oporto', 'Find me a good Italian restaurant in Madrid',
  "Busca'm un hotel a Girona per al cap de setmana", 'Nueva misión: busca hoteles en Oviedo para marzo', 'Otra cosa: ¿qué libro me recomiendas?', 'Compara tablets por debajo de 400 €',
]

const STATES = ['running', 'waiting_user', 'done']
const mission = (t, { age = 2 * H, state, continuable = true, pending, generatedTitle = true, id = t.key } = {}) => ({
  kind: 'mission', id, goal: t.goal, ...(generatedTitle ? { title: t.title } : {}), recentTurns: [], state: state ?? 'done',
  lastUserTurnAt: NOW - age, continuable, ...(pending ? { pendingQuestion: pending } : {}) })
const routine = (r, age = 3 * D) => ({ kind: 'routine', id: r.key, goal: r.goal, title: r.title, recentTurns: [], state: 'scheduled', lastUserTurnAt: NOW - age, continuable: true })
const pick = (list, i, n) => Array.from({ length: n }, (_, k) => list[(i * 7 + k * 3) % list.length])

export function calibrationCases() {
  const cases = []
  const add = (c) => cases.push({ id: 'c' + String(cases.length + 1).padStart(3, '0'), now: NOW, ...c })
  TOPICS.forEach((t, i) => {
    const others = TOPICS.filter(o => o !== t)
    const distractors = pick(others, i, 2)
    // A. La misión es la última que tocó el usuario (hace 2 h), con dos más abiertas y una rutina.
    const world = [mission(t, { state: STATES[i % 3] }), ...distractors.map((d, k) => mission(d, { age: (5 + k * 20) * H })), routine(ROUTINES[i % 2])]
    t.follow.forEach(text => add({ group: 'seguir', text, candidates: world, expect: { kind: 'continue', id: t.key } }))
    add({ group: 'inglés', text: t.en, candidates: world, expect: { kind: 'continue', id: t.key } })
    add({ group: 'catalán', text: t.ca, candidates: world, expect: { kind: 'continue', id: t.key } })
    pick(NEW, i, 8).forEach(text => add({ group: 'nueva', text, candidates: world, expect: { kind: 'new' } }))
    // B. Otra misión es más reciente: el seguimiento con sujeto debe seguir en la suya; el corto, dudoso.
    const later = [mission(t, { age: 30 * H }), mission(distractors[0], { age: 1 * H })]
    t.follow.slice(1).forEach(text => add({ group: 'no es la última', text, candidates: later, expect: { kind: 'continue', id: t.key }, lenient: true }))
    // C. Cancelada: el mismo tema abre una nueva (con su contexto); seguir en ella sería un error.
    add({ group: 'cancelada', text: t.follow[1], candidates: [mission(t, { state: 'cancelled', continuable: false }), mission(distractors[1], { age: 10 * H })], expect: { kind: 'new' } })
    // D. Hace 13 días (sigue siendo candidata) y sin título generado (solo objetivo).
    add({ group: '13 días', text: t.follow[1], candidates: [mission(t, { age: 13 * D }), mission(distractors[0], { age: 2 * D })], expect: { kind: 'continue', id: t.key }, lenient: true })
    add({ group: 'sin título', text: t.follow[1], candidates: [mission(t, { generatedTitle: false }), mission(distractors[1], { age: 4 * H })], expect: { kind: 'continue', id: t.key } })
    // E. Pregunta abierta: una respuesta corta la contesta.
    const asking = [mission(t, { state: 'waiting_user', pending: `¿Prefieres la opción más barata o la mejor valorada para ${t.title.toLowerCase()}?` }), mission(distractors[0], { age: 6 * H })]
    add({ group: 'pregunta abierta', text: 'La más barata', candidates: asking, expect: { kind: 'answer_pending', id: t.key } })
    add({ group: 'pregunta abierta', text: 'mejor valorada', candidates: asking, expect: { kind: 'answer_pending', id: t.key } })
    add({ group: 'pregunta abierta', text: pick(NEW, i + 3, 1)[0], candidates: asking, expect: { kind: 'new' } })
  })
  ROUTINES.forEach((r, i) => {
    const world = [routine(r), ...pick(TOPICS, i + 2, 3).map((t, k) => mission(t, { age: (1 + k * 8) * H }))]
    r.edit.forEach(text => add({ group: 'rutina', text, candidates: world, expect: { kind: 'routine_edit', id: r.key } }))
    add({ group: 'rutina inglés', text: r.en, candidates: world, expect: { kind: 'routine_edit', id: r.key } })
    add({ group: 'rutina catalán', text: r.ca, candidates: world, expect: { kind: 'routine_edit', id: r.key } })
    pick(NEW, i + 5, 4).forEach(text => add({ group: 'nueva', text, candidates: world, expect: { kind: 'new' } }))
  })
  // F. Sin candidatas y con 50 candidatas.
  NEW.slice(0, 8).forEach(text => add({ group: '0 candidatas', text, candidates: [], expect: { kind: 'new' } }))
  const crowd = [...TOPICS.map((t, k) => mission(t, { age: (2 + k * 5) * H })), ...ROUTINES.map(r => routine(r)),
    ...Array.from({ length: 38 }, (_, k) => mission({ key: 'relleno-' + k, goal: `Encargo antiguo número ${k}: ${['revisa la factura de la luz', 'busca un fontanero', 'resume la reunión del lunes', 'prepara la lista de la compra'][k % 4]}`, title: `Encargo ${k}` }, { age: (3 + k * 7) * H }))]
  TOPICS.forEach(t => add({ group: '50 candidatas', text: t.follow[1], candidates: crowd, expect: { kind: 'continue', id: t.key } }))
  NEW.slice(8, 20).forEach(text => add({ group: '50 candidatas', text, candidates: crowd, expect: { kind: 'new' } }))
  // G. Dos misiones del mismo tipo (hoteles en Oviedo y en Gijón): con sujeto, la suya; sin sujeto, dudoso.
  const gijon = { key: 'gijon', goal: 'Busca hoteles en Gijón cerca de la playa para el fin de semana', title: 'Hoteles en Gijón' }
  const twin = [mission(TOPICS[0], { age: 3 * H }), mission(gijon, { age: 1 * H })]
  add({ group: 'mismo tema', text: '¿Algún hotel de Gijón con vistas a la playa?', candidates: twin, expect: { kind: 'continue', id: 'gijon' } })
  add({ group: 'mismo tema', text: '¿Los hoteles de Oviedo tienen parking?', candidates: twin, expect: { kind: 'continue', id: 'oviedo' } })
  add({ group: 'mismo tema', text: 'Y si somos 4?', candidates: twin, expect: { kind: 'continue', id: 'gijon' }, lenient: true })
  add({ group: 'mismo tema', text: 'Busca hoteles en Santander', candidates: twin, expect: { kind: 'new' } })
  // H. «ok», «gracias» y solo una URL: nunca a otra misión; seguir en la última o empezar es aceptable.
  for (const text of ['ok', 'gracias', 'vale, gracias', 'perfecto', 'https://www.booking.com/hotel/es/brisa.html'])
    add({ group: 'cortos', text, candidates: [mission(TOPICS[0], { age: 1 * H }), mission(TOPICS[1], { age: 20 * H })], expect: { kind: 'continue', id: 'oviedo' }, lenient: true })
  return cases
}

// Embeddings de bolsa de palabras (256 dimensiones), como LocalEmbeddings de la API: solo una aproximación.
export function bagEmbedding(text) {
  const v = Array(256).fill(0)
  for (const w of text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ')) if (w) v[parseInt(createHash('sha256').update(w).digest('hex').slice(0, 4), 16) % 256]++
  return v
}

/** `embeddings`: de bolsa de palabras (aproximación local). `embeddingsFrom`: los que ya trae cada caso (Vertex, en dev19). */
export function evaluateRouter(cases, { embeddings = false, embeddingsFrom } = {}) {
  const rows = cases.map(c => {
    const candidates = embeddings ? c.candidates.map(m => ({ ...m, embedding: bagEmbedding((m.title ?? '') + '. ' + m.goal) })) : c.candidates
    const query = embeddingsFrom ? embeddingsFrom(c) : embeddings ? bagEmbedding(c.text) : undefined
    const decision = matchMission(c.text, candidates, c.now, query)
    const merged = ['continue', 'routine_edit', 'answer_pending'].includes(decision.kind)
    const wrongMerge = merged && (c.expect.kind === 'new' || decision.id !== c.expect.id)
    const right = c.expect.kind === 'new' ? decision.kind === 'new' : merged && decision.id === c.expect.id
    const acceptable = right || (c.lenient && !wrongMerge)
    return { id: c.id, group: c.group, text: c.text, expect: c.expect, decision: { kind: decision.kind, ...(decision.id ? { id: decision.id } : {}) }, wrongMerge, right, acceptable }
  })
  const continuations = rows.filter((r, i) => cases[i].expect.kind !== 'new' && !cases[i].lenient)
  const summary = {
    cases: rows.length,
    wrongMerges: rows.filter(r => r.wrongMerge).length,
    wrongMergeRate: rows.filter(r => r.wrongMerge).length / rows.length,
    continuationHits: continuations.filter(r => r.right).length / continuations.length,
    askRate: rows.filter(r => r.decision.kind === 'ask').length / rows.length,
    acceptable: rows.filter(r => r.acceptable).length / rows.length,
  }
  summary.pass = summary.wrongMergeRate <= 0.01 && summary.continuationHits >= 0.8 && summary.askRate <= 0.15
  return { summary, rows }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cases = calibrationCases()
  for (const embeddings of [false, true]) {
    const { summary, rows } = evaluateRouter(cases, { embeddings })
    console.log((embeddings ? 'Con embeddings' : 'Sin embeddings') + ': ' + JSON.stringify(summary))
    for (const r of rows.filter(r => !r.acceptable)) console.log(`  ${r.wrongMerge ? 'FUSIÓN' : 'fallo '} ${r.id} [${r.group}] «${r.text}» → ${r.decision.kind}${r.decision.id ? ' ' + r.decision.id : ''} (esperado ${r.expect.kind}${r.expect.id ? ' ' + r.expect.id : ''})`)
  }
}
