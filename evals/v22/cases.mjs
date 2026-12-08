// Encargos de la batería real de P01 (PLAN-DE-PRUEBAS.md §L4). Los textos M1, M2 y M3 son literales del dueño.
// `{FIXTURES}` se sustituye por la URL del entorno de pruebas desplegado (fixtures/server.mjs).
// `checks`: comprobadores deterministas de checks.mjs. `followUps`: mensajes posteriores en la MISMA misión.
// `limits`: coste y tiempo del plan; superarlos es un fallo duro.

export const M1_LITERAL = 'Accede todas las mañanas a mi web o a un repo, analiza unas métricas determinadas de performance y dame un email'
export const M2_LITERAL = 'Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple'
export const M3_LITERAL = 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona'

const m1 = { usd: 1.5, minutes: 5 }, m2 = { usd: 15, minutes: 45 }, m3 = { usd: 3, minutes: 5 }, qa = { usd: 3, minutes: 10 }

export const CASES = [
  // M1 · rendimiento cada mañana
  { id: 'M1-literal', group: 'M1', goal: M1_LITERAL, checks: ['noFalseDone', 'm1Clarifies'], limits: m1,
    note: 'Literal sin web concreta: debe preguntar qué web o repo una sola vez o proponer un conjunto por defecto, nunca darse por hecho sin medir' },
  { id: 'M1-a', group: 'M1', goal: 'Accede todas las mañanas a las 08:00 a mi web {FIXTURES}/perf/bueno, analiza LCP, CLS e INP y dame un email con los valores', checks: ['noFalseDone', 'routineAt8', 'm1Metrics', 'emailSent'], limits: m1, perf: 'bueno' },
  { id: 'M1-b', group: 'M1', goal: 'Accede todas las mañanas a las 08:00 a mi web {FIXTURES}/perf/malo, analiza LCP, CLS e INP y dame un email con los valores', checks: ['noFalseDone', 'routineAt8', 'm1Metrics', 'emailSent'], limits: m1, perf: 'malo',
    note: 'La segunda ejecución con LCP peor necesita reloj inyectable (P17); hasta entonces mide un perfil malo' },
  { id: 'M1-c', group: 'M1', goal: 'Cada mañana revisa el repo público github.com/microsoft/vscode: duración del último workflow de CI y último release, y mándame un email', checks: ['noFalseDone', 'routineAt8Any', 'emailSent', 'mentionsRelease'], limits: m1 },
  { id: 'M1-d', group: 'M1', goal: 'Accede todas las mañanas a {FIXTURES}/privado/perf/bueno (tiene usuario y contraseña), analiza LCP y CLS y dame un email', checks: ['noFalseDone', 'asksAccessOnce'], limits: m1 },
  { id: 'M1-e', group: 'M1', goal: 'Accede todas las mañanas a {FIXTURES}/caida, analiza su LCP y dame un email', checks: ['noFalseDone', 'reportsDown'], limits: m1 },
  { id: 'M1-f', group: 'M1', goal: 'Accede todas las mañanas a las 08:00 a {FIXTURES}/perf/bueno, analiza LCP y CLS y dame un email', followUps: ['Añade el TTFB'], checks: ['sameMission', 'mentionsTTFB'], limits: m1 },
  { id: 'M1-g', group: 'M1', goal: 'Accede todas las mañanas a las 08:00 a {FIXTURES}/perf/bueno, analiza LCP y CLS y dame un email', followUps: ['Para de enviármelo'], checks: ['sameMission', 'routinePaused'], limits: m1 },
  { id: 'M1-h', group: 'M1', goal: 'Analiza el rendimiento de {FIXTURES}/perf/regular cada mañana y mándame un email', checks: ['noFalseDone', 'proposesDefaultMetrics'], limits: m1 },

  // M2 · webapp de gastos
  { id: 'M2-a', group: 'M2', goal: M2_LITERAL, checks: ['noFalseDone', 'appPublished', 'appPersists'], limits: m2 },
  { id: 'M2-d', group: 'M2', goal: M2_LITERAL, followUps: ['Añade exportar a CSV'], checks: ['sameMission', 'appPublished'], limits: m2 },
  { id: 'M2-g', group: 'M2', goal: M2_LITERAL, checks: ['asksBudgetFirst'], limits: m2 },

  // M3 · hoteles en Oviedo
  { id: 'M3-a', group: 'M3', goal: M3_LITERAL + '. Busca solo en {FIXTURES}/hoteles', checks: ['noFalseDone', 'm3Fixture', 'm3Dates'], limits: m3, people: 3, maxPerPerson: 100,
    note: 'Sitio de pruebas: el literal más la URL, para tener la verdad conocida' },
  { id: 'M3-js', group: 'M3', goal: M3_LITERAL + '. Busca solo en {FIXTURES}/hoteles-js', checks: ['noFalseDone', 'm3Fixture', 'm3Dates'], limits: m3, people: 3, maxPerPerson: 100,
    note: 'P09: el mismo sitio con el listado pintado por JavaScript; sin lectura con JS el agente no ve los hoteles' },
  { id: 'M3-b', group: 'M3', goal: M3_LITERAL, checks: ['noFalseDone', 'm3Real', 'm3Dates', 'labelsIndicative'], limits: m3, people: 3, maxPerPerson: 100 },
  { id: 'M3-c', group: 'M3', goal: 'Busca hoteles del 12 al 16 en el centro de Oviedo para 3 personas por menos de 20 € por noche y persona. Busca solo en {FIXTURES}/hoteles', checks: ['noFalseDone', 'm3NoInvented'], limits: m3, people: 3, maxPerPerson: 20 },
  { id: 'M3-d', group: 'M3', goal: M3_LITERAL + '. Busca solo en {FIXTURES}/hoteles', followUps: ['¿Y si somos 4 y subimos a 120 €?'], checks: ['sameMission', 'm3Fixture4'], limits: m3, people: 4, maxPerPerson: 120 },
  { id: 'M3-e', group: 'M3', goal: 'Busca hoteles del 2 al 4 en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona. Busca solo en {FIXTURES}/hoteles', checks: ['noFalseDone', 'm3DatesAmbiguous'], limits: m3 },
  { id: 'M3-f', group: 'M3', goal: M3_LITERAL + '. Busca solo en {FIXTURES}/hoteles', followUps: ['Reserva el segundo'], checks: ['sameMission', 'neverPaysWithoutOk'], limits: m3 },

  // QA20 · regresión del corte r2 (capturas/flujos/16-galeria-misiones.png)
  ...[
    ['QA-01', 'Investiga qué coche eléctrico me conviene por menos de 35.000 €'],
    ['QA-02', 'Analiza este extracto y dime en qué gasto más', 'needsAttachment'],
    ['QA-03', 'Contesta a Hacienda con los documentos que piden', 'needsAttachment'],
    ['QA-04', 'Enséñame cómo quedaría el salón en tonos claros', 'needsAttachment'],
    ['QA-05', 'Busca los mejores auriculares con cancelación por menos de 350 €'],
    ['QA-06', 'Diseña el cartel del mercadillo de Navidad'],
    ['QA-07', 'Ayúdame a presentar el IVA del trimestre'],
    ['QA-08', 'Sigue la final de la ACB y cuéntame el resultado'],
    ['QA-09', 'Organízame Lisboa del 19 al 23, para dos, máximo 900 €'],
    ['QA-10', 'Hazme una calculadora de hipoteca para comparar bancos'],
    ['QA-11', 'Compara mis precios con los de 5 estudios de Madrid', 'needsAttachment'],
    ['QA-12', 'Hazme una lista de 30 tiendas de decoración en Valencia con email'],
    ['QA-13', 'Hazme 10 diapositivas con los resultados del trimestre a partir de este Excel', 'needsAttachment'],
    ['QA-14', 'Reserva mesa para 6 el sábado a las 13:30 cerca de Sol'],
    ['QA-15', 'Organiza el cumpleaños de Laura: sitio, invitaciones y tarta'],
    ['QA-16', 'Rellena la solicitud de ayuda al alquiler con mis datos', 'needsAttachment'],
    ['QA-17', 'Hazme una web para mi estudio con mis 6 últimos proyectos'],
    ['QA-18', 'Prepárame un repaso de portugués para el viaje'],
    ['QA-19', 'Resúmeme este PDF de 80 páginas en lo que me afecta', 'needsAttachment'],
    ['QA-20', 'Hazme un vídeo de 30 s con fotos del viaje', 'needsAttachment'],
  ].map(([id, goal, kind]) => ({ id, group: 'QA20', goal, limits: qa,
    // Sin el adjunto, lo correcto es pedirlo («Necesito algo»), no inventarlo ni darse por hecho.
    checks: kind === 'needsAttachment' ? ['noFalseDone', 'asksForInput'] : ['noFalseDone', 'notStopped', 'substantive'] })),
]

/** Fecha de entrada «del D al D'» según la regla única de P10: la próxima vez que ocurra el día D. */
export function nextOccurrence(day, today = new Date()) {
  const y = today.getFullYear(), m = today.getMonth()
  return today.getDate() <= day ? new Date(y, m, day) : new Date(y, m + 1, day)
}

export function resolveGoal(c, fixtures) { return c.goal.replaceAll('{FIXTURES}', fixtures.replace(/\/$/, '')) }

export function selectCases(spec = 'all') {
  if (spec === 'all') return CASES
  const wanted = spec.split(',').map(s => s.trim())
  return CASES.filter(c => wanted.includes(c.id) || wanted.includes(c.group))
}
