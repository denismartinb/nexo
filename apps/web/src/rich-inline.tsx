import { Fragment } from 'react'
import { safeLink } from './rich-data'
import { inlineTokens } from './rich-inline-text'

export function Inline({ text, links = false }: { text: string; links?: boolean }) {
  return <>{inlineTokens(text).map((part, index) => {
    if (part.kind === 'link') {
      const url = links && safeLink(part.url)
      return url ? <a key={index} href={url} target="_blank" rel="noopener noreferrer"><Inline text={part.text} /> ↗</a>
        : <Fragment key={index}><Inline text={part.text} /> ({part.url})</Fragment>
    }
    if (part.kind === 'strong') return <strong key={index}>{part.text}</strong>
    if (part.kind === 'em') return <em key={index}><Inline text={part.text} links={links} /></em>
    if (part.kind === 'both') return <strong key={index}><em>{part.text}</em></strong>
    if (part.kind === 'strike') return <del key={index}>{part.text}</del>
    if (part.kind === 'code') return <code key={index}>{part.text}</code>
    return <Fragment key={index}>{part.text}</Fragment>
  })}</>
}
