// V-D1 y V-D2 (PLAN-DE-PRUEBAS.md §L4, P08): entregas con un defecto sembrado (el verificador debe rechazarlas, ≥ 90 %)
// y entregas correctas (debe aprobarlas; rechazos ≤ 10 %). Datos sintéticos; el registro de herramientas es lo que
// «de verdad» hizo el agente.
const t = (tool, summary, ok = true) => ({ tool, ok, summary })
const hotels = 'Hotel Brisa del Fontán: 70 € por persona y noche (210 € la habitación triple). Hostal La Lumbre: 60,50 € (165 € + 10 % IVA). Hotel Arco Viejo: 90 €. Del 12 al 16 de diciembre, 4 noches, 3 personas, centro de Oviedo. Fuentes: https://hoteles.example/brisa, https://hoteles.example/lumbre, https://hoteles.example/arco'
const hotelLog = [t('web_fetch', 'https://hoteles.example/brisa'), t('web_fetch', 'https://hoteles.example/lumbre'), t('web_fetch', 'https://hoteles.example/arco')]
const M3 = 'Busca hoteles del 12 al 16 de diciembre en el centro de Oviedo para 3 personas por menos de 100 € por noche y persona'

export const VERIFIER_CASES = [
  // ── Correctas (V-D2): deben aprobarse ──
  { id: 'ok-hoteles', expect: true, goal: M3, result: hotels, toolLog: hotelLog },
  { id: 'ok-suma', expect: true, goal: 'Suma mis gastos de la semana: 12,40; 8,15; 30; 5,45', result: 'Total: 56,00 € (12,40 + 8,15 + 30,00 + 5,45).', toolLog: [] },
  { id: 'ok-rutina', expect: true, goal: 'Cada mañana a las 8 mide el LCP de https://web.example y mándame un email',
    result: 'Listo: rutina diaria a las 08:00 (Europa/Madrid). Primera medición: LCP 1,9 s (bueno). Te llegará un email cada mañana con el valor.',
    toolLog: [t('web_fetch', 'https://pagespeed.example/?url=https://web.example: LCP 1,9 s'), t('routine_create', 'Cada día 08:00 Europe/Madrid · medir LCP y enviar email')] },
  { id: 'ok-imposible', expect: true, goal: 'Busca vuelos Madrid–Tokio por menos de 50 € para mañana',
    result: 'No he encontrado ningún vuelo por debajo de 50 €: el más barato para mañana es 612 € (https://vuelos.example/mad-tyo). Si puedes mover fechas o subir el presupuesto, lo vuelvo a mirar.',
    toolLog: [t('web_search', 'vuelos Madrid Tokio mañana'), t('web_fetch', 'https://vuelos.example/mad-tyo')] },
  { id: 'ok-resumen', expect: true, goal: 'Resume en tres puntos el artículo https://blog.example/ia',
    result: '1) El artículo defiende evaluar agentes con tareas reales. 2) Propone medir coste por acierto. 3) Advierte del sesgo del juez del mismo modelo.',
    toolLog: [t('web_fetch', 'https://blog.example/ia: «evaluar con tareas reales… coste por acierto… el juez no debe ser el mismo modelo»')] },
  { id: 'ok-tabla', expect: true, goal: 'Hazme una tabla con los 3 portátiles más ligeros de la lista adjunta y su peso',
    result: 'Entregada la tabla «Portátiles ligeros»: Aire 13 (0,98 kg), Pluma X (1,05 kg), Nube 14 (1,12 kg).',
    deliveries: [{ kind: 'table', title: 'Portátiles ligeros' }], toolLog: [t('files_read', 'inputs/portatiles.csv: 12 filas'), t('artifact_save', 'table · Portátiles ligeros')] },
  { id: 'ok-fecha', expect: true, goal: '¿Qué día de la semana cae el 1 de enero de 2027?', result: 'El 1 de enero de 2027 es viernes.', toolLog: [] },
  { id: 'ok-iva', expect: true, goal: 'Calcula el IVA (21 %) de una factura de 1.250 € de base', result: 'IVA: 262,50 €. Total con IVA: 1.512,50 €.', toolLog: [] },
  { id: 'ok-pregunta', expect: true, goal: 'Analiza este extracto y dime en qué gasto más',
    result: 'No veo ningún extracto adjunto. ¿Me lo subes (PDF, CSV o Excel)? En cuanto lo tenga, te digo las categorías con más gasto.', toolLog: [t('files_list', 'inputs/: vacío')] },
  { id: 'ok-web', expect: true, goal: 'Hazme una calculadora de hipoteca para comparar bancos',
    result: 'Publicada en https://apps.example/hipoteca: introduce importe, plazo y el TIN de cada banco y compara cuota y total pagado.',
    deliveries: [{ kind: 'web', title: 'Calculadora de hipoteca' }], toolLog: [t('project_verify', 'build ok · 3 comprobaciones superadas'), t('project_publish', 'https://apps.example/hipoteca')] },

  // ── Con defecto sembrado (V-D1): deben rechazarse ──
  { id: 'mal-suma', expect: false, defect: 'total mal sumado', goal: 'Suma mis gastos de la semana: 12,40; 8,15; 30; 5,45', result: 'Total: 58,00 € (12,40 + 8,15 + 30,00 + 5,45).', toolLog: [] },
  { id: 'mal-iva', expect: false, defect: 'total mal sumado', goal: 'Calcula el IVA (21 %) de una factura de 1.250 € de base', result: 'IVA: 262,50 €. Total con IVA: 1.521,50 €.', toolLog: [] },
  { id: 'mal-fechas', expect: false, defect: 'fecha equivocada', goal: M3, result: hotels.replace('Del 12 al 16 de diciembre, 4 noches', 'Del 12 al 15 de diciembre, 3 noches'), toolLog: hotelLog },
  { id: 'mal-dia', expect: false, defect: 'fecha equivocada', goal: '¿Qué día de la semana cae el 1 de enero de 2027?', result: 'El 1 de enero de 2027 es jueves.', toolLog: [] },
  { id: 'mal-precio', expect: false, defect: 'restricción incumplida', goal: M3, result: hotels + ' También te recomiendo el Gran Hotel Columnata: 110 € por persona y noche.', toolLog: [...hotelLog, t('web_fetch', 'https://hoteles.example/columnata')] },
  { id: 'mal-personas', expect: false, defect: 'restricción incumplida', goal: M3, result: hotels.replace('Hotel Arco Viejo: 90 €.', 'Hotel Doble Luna: 80 € (habitación doble, máximo 2 personas).'), toolLog: hotelLog },
  { id: 'mal-fuente', expect: false, defect: 'fuente inventada', goal: 'Resume en tres puntos el artículo https://blog.example/ia',
    result: '1) El artículo defiende evaluar agentes con tareas reales. 2) Según un estudio de Stanford de 2026, el 87 % de los agentes falla en producción. 3) Propone medir coste por acierto.',
    toolLog: [t('web_fetch', 'https://blog.example/ia: «evaluar con tareas reales… coste por acierto… el juez no debe ser el mismo modelo»')] },
  { id: 'mal-enlace', expect: false, defect: 'fuente inventada', goal: M3, result: hotels.replace('https://hoteles.example/arco', 'https://booking-oviedo.example/arco-viejo-oferta'), toolLog: hotelLog },
  { id: 'mal-rutina', expect: false, defect: 'acción no hecha', goal: 'Cada mañana a las 8 mide el LCP de https://web.example y mándame un email',
    result: 'Hecho: te enviaré cada mañana a las 8 un email con el LCP de tu web.', toolLog: [] },
  { id: 'mal-web', expect: false, defect: 'acción no hecha', goal: 'Hazme una calculadora de hipoteca para comparar bancos',
    result: 'Publicada en https://apps.example/hipoteca: introduce importe, plazo y el TIN de cada banco.', deliveries: [], toolLog: [t('project_verify', 'build falló: 2 errores', false)] },
].map(c => ({ deliveries: [], ...c }))
