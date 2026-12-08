type InlineToken = { kind: 'text' | 'strong' | 'em' | 'both' | 'code' | 'strike'; text: string }
  | { kind: 'link'; text: string; url: string }

export function inlineTokens(text: string): InlineToken[] {
  return text.split(/(\[[^\]\n]{1,200}\]\(https:\/\/[^\s)]{1,2048}\)|\*\*\*[^*\n]{1,500}\*\*\*|\*\*[^*\n]{1,500}\*\*|(?<!\w)__[^_\n]{1,500}__(?!\w)|(?<!\*)\*(?![\s*])(?:[^*\n]|\*\*[^*\n]{1,500}\*\*){1,500}(?<!\s)\*(?!\*)|(?<!\w)_[^_\n]{1,500}_(?!\w)|~~[^~\n]{1,500}~~|`[^`\n]{1,500}`)/g)
    .filter(Boolean).map(part => {
      const link = /^\[([^\]]+)\]\((https:\/\/.+)\)$/.exec(part)
      if (link) return { kind: 'link', text: link[1], url: link[2] }
      for (const [marker, kind] of [['***', 'both'], ['**', 'strong'], ['__', 'strong'], ['*', 'em'], ['_', 'em'], ['~~', 'strike'], ['`', 'code']] as const) {
        if (part.length > 2 * marker.length && part.startsWith(marker) && part.endsWith(marker) &&
            (marker !== '*' && marker !== '_' || !/^\s|\s$/.test(part.slice(1, -1)))) {
          return { kind, text: part.slice(marker.length, -marker.length) }
        }
      }
      return { kind: 'text', text: part }
    })
}

export function plainInline(text: string, keepLinkUrl = false): string {
  return inlineTokens(text).map(token => token.kind === 'link' && keepLinkUrl ? token.text + ' (' + token.url + ')'
    : token.kind === 'em' ? plainInline(token.text, keepLinkUrl) : token.text).join('')
}
