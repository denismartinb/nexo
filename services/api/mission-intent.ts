const normalize = (goal: string) => goal.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim()

export function wantsInteractiveProject(goal: string) {
  return /^(?:(?:por favor[, ]+|quiero que |puedes |podrias )*)(?:haz(?:me)?|crea(?:me)?|construye(?:me)?|disena(?:me)?|programa(?:me)?|desarrolla(?:me)?)\s+(?:un[ao]?\s+)?(?:calculadora|simulador[ae]?|mini[ -]?app|aplicacion interactiva)\b/.test(normalize(goal))
}

export function missingDocumentQuestion(goal: string) {
  if (/https?:\/\/|\n\s*\S|:\s+\S{25}/i.test(goal)) return
  if (!/^(?:(?:por favor[, ]+|quiero que |puedes |podrias )*)(?:analiza(?:me)?|resume(?:me)?|revisa(?:me)?|lee(?:me)?|compara(?:me)?|extrae(?:me)?(?:\s+\w+){0,4}\s+de)\s+(?:este|esta|estos|estas|el|la|los|las)\s+(?:pdf|extracto|documento|archivo|contrato|factura|informe|hoja de calculo)\b/.test(normalize(goal))) return
  if (/\b(?:busca|localiza|descarga|abre|adjunte|incluido|en (?:drive|gmail|mi correo)|de (?:drive|gmail|mi correo))\b/.test(normalize(goal))) return
  return '¿Puedes adjuntar el documento o pegar aquí el texto que quieres que revise?'
}
