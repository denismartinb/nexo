import { Fragment } from 'react'
import { safeLink } from './rich-data'

export function Inline({ text, links = false }: { text: string; links?: boolean }) {
  return <>{text.split(/(\[[^\]]{1,200}\]\(https:\/\/[^\s)]{1,2048}\)|\*\*[^*\n]{1,500}\*\*|`[^`\n]{1,500}`)/g).map((part, index) => {
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(part)
    if (link) return links && safeLink(link[2]) ? <a key={index} href={safeLink(link[2])} target="_blank" rel="noopener noreferrer">{link[1]} ↗</a> : <Fragment key={index}>{link[1]} ({link[2]})</Fragment>
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    return <Fragment key={index}>{part}</Fragment>
  })}</>
}
