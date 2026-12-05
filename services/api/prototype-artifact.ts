import { z } from 'zod'
import { previewHeaders } from './canvas.ts'

const title = z.string().trim().min(1).max(120)
const body = z.string().trim().min(1).max(1500)
const heading = z.object({ title }).strict()
const block = z.discriminatedUnion('type', [
  z.object({ type: z.literal('section'), title, body }).strict(),
  z.object({ type: z.literal('disclosure'), title, body }).strict(),
  z.object({ type: z.literal('choice'), title, options: z.array(title).min(2).max(6) }).strict(),
  z.object({ type: z.literal('diagram'), title, nodes: z.array(title).min(2).max(4) }).strict(),
])
type Prototype = { title: string; blocks: z.infer<typeof block>[] }

export function readPrototype(lines: string): Prototype | undefined {
  if (lines.length > 16_000) return
  try {
    const [first, ...rest] = lines.trim().split('\n')
    if (rest.length > 8) return
    return { ...heading.parse(JSON.parse(first)), blocks: rest.map(line => block.parse(JSON.parse(line))) }
  } catch { return }
}

const escape = (value: string) => value.replace(/[&<>"']/g, char => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!
))

export function prototypeHtml(item: Prototype) {
  const title = escape(item.title)
  const blocks = item.blocks.map((block, index) => {
    const label = escape(block.title)
    switch (block.type) {
      case 'section': return '<section><h2>' + label + '</h2><p>' + escape(block.body) + '</p></section>'
      case 'disclosure': return '<details><summary>' + label + '</summary><p>' + escape(block.body) + '</p></details>'
      case 'choice': return '<fieldset><legend>' + label + '</legend>' + block.options
        .map(option => '<label><input type="radio" name="choice-' + index + '"> ' + escape(option) + '</label>').join('') + '</fieldset>'
      case 'diagram': return '<figure><figcaption>' + label + '</figcaption><ol>' + block.nodes
        .map((node, i) => '<li>' + (i ? '<svg aria-hidden="true" width="24" height="20" viewBox="0 0 24 20"><path d="M12 2v14m-5-5 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2"/></svg>' : '') +
          '<span>' + escape(node) + '</span></li>').join('') + '</ol></figure>'
    }
  })
  const csp = previewHeaders['Content-Security-Policy'].replace('; sandbox', '')
  return '<!doctype html><html lang="es"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp +
    '"><meta name="viewport" content="width=device-width"><title>' + title + '</title><style>' +
    'body{margin:auto;padding:32px;max-width:68ch;background:#edf4f8;color:#172947;font:1rem/1.55 system-ui}' +
    'section,details,fieldset,figure{margin:1rem 0;padding:1rem;border-radius:12px;border:1px solid #b8cddd;background:white}' +
    'h2,p,ol{margin:0}p{white-space:pre-wrap}summary,label{cursor:pointer}label{display:block;padding:4px}details[open] p{padding-top:.75rem}' +
    'ol{list-style:none;padding:0;text-align:center}li span{display:block;background:#edf4f8;padding:.5rem;border-radius:8px}' +
    'li svg{display:block;margin:auto}main{overflow-wrap:anywhere}</style><main><h1>' + title + '</h1>' + blocks.join('') + '</main></html>'
}

export type { Prototype }
