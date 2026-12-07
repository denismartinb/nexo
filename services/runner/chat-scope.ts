export function isChatOnly(text: string) {
  const normalized = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  if (/\b(?:solo|unicamente|solamente)\s+(?:en\s+)?(?:este|el)\s+chat\b/.test(normalized)) return true
  if (/\b(?:anade|agrega|incluye|cambia|actualiza|corrige|modifica|sustituye|reemplaza|calcula|recalcula|usa|quita|elimina)\b/.test(normalized)) return false
  return /\?/.test(normalized)
}
