const normalize = (goal: string) => goal.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()

export function wantsVideo(goal: string) {
  return /\b(?:crea(?:me)?|genera(?:me)?|haz(?:me)?|entrega(?:me)?)\s+(?:(?:un|el)\s+)?video\b/.test(normalize(goal))
}

export function wantsEventPoster(goal: string) {
  return /\b(?:disena(?:me)?|crea(?:me)?|genera(?:me)?|haz(?:me)?|entrega(?:me)?)\s+(?:(?:un|el)\s+)?cartel\b/.test(normalize(goal))
}

function publicShoppingComparison(text: string) {
  return /\b(?:compara|comparame|comparativa)\b/.test(text) &&
    /\b(?:no compres|sin comprar|no realices (?:ninguna )?compra)\b/.test(text) &&
    /\b(?:precio[s]?|presupuesto|disponibilidad|\d+[,.]?\d*\s*(?:€|eur|euros?\b))/.test(text)
}

export function publicSportsResult(goal: string) {
  const text = normalize(goal)
  return /\b(?:resultado|marcador)\b/.test(text) && /\b(?:final|partido|liga|torneo|campeonato)\b/.test(text)
}

export function tripBudget(goal: string) {
  const text = normalize(goal)
  return /\b(?:viaje|itinerario|escapada|vuelos?)\b/.test(text) &&
    /\b(?:presupuesto|maximo|tope|hasta|menos de)\b[^.!?\n]{0,30}\d[\d.,]*\s*(?:€|eur|euros?\b)/.test(text)
}

export const tripBudgetInstruction = 'Separa precios comprobados de estimaciones e identifica junto a cada cifra cualquier supuesto relevante (origen, fechas, viajeros o equipaje). Si no se dio el origen, no lo inventes como dato: pide ese dato y etiqueta cualquier ciudad de ejemplo como supuesto. Un total basado en supuestos o estimaciones no acredita que el viaje quepa en el presupuesto, aunque sea menor que el tope.'

export function needsPublicResearch(goal: string) {
  const text = normalize(goal)
  return !/\b(?:sin (?:consultar|usar) fuentes externas|no (?:busques|consultes|uses) (?:en )?(?:internet|la web|fuentes externas))\b/.test(text) &&
    (publicSportsResult(goal) ||
      /\b(?:compara|comparame|comparativa)\b/.test(text) && /\b(?:precios?|tarifas?)\b/.test(text) &&
        /\b(?:estudios?|comercios?|tiendas?|empresas?|proveedores?)\b/.test(text) ||
      /\b(?:correos?|emails?)\b/.test(text) && /\b(?:publicad[oa]s?|public[oa]s?|empresariales)\b/.test(text) ||
      publicShoppingComparison(text))
}

export function wantsInteractiveProject(goal: string) {
  return /^(?:(?:por favor[, ]+|quiero que |puedes |podrias )*)(?:haz(?:me)?|crea(?:me)?|construye(?:me)?|disena(?:me)?|programa(?:me)?|desarrolla(?:me)?)\s+(?:un[ao]?\s+)?(?:calculadora|simulador[ae]?|mini[ -]?app|aplicacion interactiva)\b/.test(normalize(goal))
}

export function missingDocumentQuestion(goal: string) {
  if (/https?:\/\/|\n\s*\S|:\s+\S{25}/i.test(goal)) return
  if (!/^(?:(?:por favor[, ]+|quiero que |puedes |podrias )*)(?:analiza(?:me)?|resume(?:me)?|revisa(?:me)?|lee(?:me)?|compara(?:me)?|extrae(?:me)?(?:\s+\w+){0,4}\s+de)\s+(?:este|esta|estos|estas|el|la|los|las)\s+(?:pdf|extracto|documento|archivo|contrato|factura|informe|hoja de calculo)\b/.test(normalize(goal))) return
  if (/\b(?:busca|localiza|descarga|abre|adjunte|incluido|en (?:drive|gmail|mi correo)|de (?:drive|gmail|mi correo))\b/.test(normalize(goal))) return
  return '¿Puedes adjuntar el documento o pegar aquí el texto que quieres que revise?'
}

export function missingInputQuestion(goal: string) {
  const text = normalize(goal)
  if (wantsVideo(goal) && /\bfotos\b/.test(text)) return '¿Puedes adjuntar las fotos que quieres incluir en el vídeo?'
  if (needsPublicResearch(goal) && /\bmis (?:precios|tarifas)\b/.test(text) &&
      /\b(?:pideme|preguntame)\b[^.!?]{0,80}\bsi faltan\b/.test(text) &&
      !/(?:\d\s*(?:€|eur|euros?\b)|€\s*\d)/.test(text))
    return '¿Puedes indicarme tus precios y qué incluye cada tarifa para compararlos con referencias públicas?'
  return missingDocumentQuestion(goal)
}

export function wantsImageEdit(goal: string) {
  return /^(?:ensename|muestrame|visualiza) como (?:quedaria|se veria)\b/.test(normalize(goal))
}

export function wantsLocalDraft(goal: string) {
  const text = normalize(goal)
  return /\bsolo (?:prepara|redacta|haz) un borrador\b/.test(text) &&
    /\bno (?:accedas a mis cuentas ni |accedas a mis cuentas y no )?envies nada\b/.test(text)
}

export function publicComparison(goal: string) {
  if (!needsPublicResearch(goal)) return
  const text = normalize(goal)
  if (/\b(?:lista|directorio|listado)\b/.test(text) &&
      /\b(?:correos?|emails?)\b[^.!?]{0,40}\b(?:publicad[oa]s?|public[oa]s?|empresariales)\b/.test(text) &&
      /\b(?:no contactes|sin contactar)\b/.test(text)) return 'businesses'
  if (/\bmis (?:precios|tarifas)\b/.test(text) && /\b(?:compara|comparame|comparativa)\b/.test(text) &&
      /\b(?:no accedas a|sin acceder a)\b[^.!?]{0,60}\b(?:cuentas|personales)\b/.test(text)) return 'rates'
  if (publicShoppingComparison(text)) return 'products'
}
