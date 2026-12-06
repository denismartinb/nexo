const htmlFence = /```html[ \t]*\r?\n([\s\S]*?)```/i

export function extractHtmlDocument(text: string) {
  return htmlFence.exec(text)?.[1].trim() || undefined
}

export function removeHtmlDocumentFence(text: string) {
  return text.replace(htmlFence, '').trim()
}

export function sandboxedDocument(html: string) {
  const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'; object-src \'none\';">'
  const withoutPolicy = html.replace(/<meta\b(?=[^>]*http-equiv\s*=\s*["']?Content-Security-Policy["']?)[^>]*>/gi, '')
  if (/<head\b[^>]*>/i.test(withoutPolicy)) return withoutPolicy.replace(/<head\b[^>]*>/i, match => match + policy)
  if (/<html\b[^>]*>/i.test(withoutPolicy)) return withoutPolicy.replace(/<html\b[^>]*>/i, match => match + '<head>' + policy + '</head>')
  return '<!doctype html><html lang="es"><head>' + policy + '</head><body>' + withoutPolicy + '</body></html>'
}
