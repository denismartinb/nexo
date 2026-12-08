export function portfolioSize(goal: string) {
  const text = goal.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  if (!/\b(?:haz(?:me)?|crea(?:me)?|disena(?:me)?|prepara(?:me)?)\b[^.!?]{0,50}\bweb\b/.test(text) ||
      !/\b(?:borrador local|no publiques)\b/.test(text) ||
      !/\b(?:pideme|preguntame)\b[^.!?]{0,50}\b(?:falten|faltan)\b/.test(text)) return
  const count = /\bmis (\d{1,2}|seis) (?:ultimos )?proyectos\b/.exec(text)?.[1]
  if (count) return count === 'seis' ? 6 : Number(count) || undefined
}

export function portfolioEntries(messages: string[]) {
  const projects = new Map<string, string>()
  for (const text of messages) for (const line of text.split('\n')) {
    const entry = /^\s*(?:\d+[.)]|[-*])\s+(.{2,240}?)\s*$/.exec(line)?.[1]
    if (entry) projects.set(entry.toLocaleLowerCase('es'), entry)
  }
  return [...projects.values()]
}

export function portfolioQuestion(count: number) {
  return `Para terminar la web privada, pega aquí ${count === 1 ? 'el proyecto que falta' : 'los ' + count + ' proyectos que faltan'}. Usa una línea numerada por proyecto con su nombre y una breve descripción.`
}

export function portfolioHtml(projects: string[], count: number) {
  const escape = (text: string) => text.replace(/[&<>`]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '`': '&#96;' })[char]!)
  const missing = count - projects.length
  return '```html\n<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>Proyectos del estudio</title><style>body{margin:2rem auto;max-width:60rem;padding:0 1.5rem;font:1.15rem system-ui;color:#172434}' +
    'li{margin:.75rem 0;padding:1rem;background:#f2f6f7;border-radius:.5rem;overflow-wrap:anywhere}</style></head><body>' +
    '<h1>Proyectos del estudio</h1>' + (missing > 0 ? '<p>Borrador provisional · proyectos pendientes: ' + missing + '</p>' : '') +
    '<ol>' + projects.map(project => '<li>' + escape(project) + '</li>').join('') + '</ol></body></html>\n```'
}
