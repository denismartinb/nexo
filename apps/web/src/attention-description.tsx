import { useState } from 'react'

export function AttentionDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  return <div className="nx-attention-description">
    <p className={expanded ? 'is-expanded' : undefined}>{text}</p>
    {text.length > 120 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Ver menos' : 'Ver más'}
    </button>}
  </div>
}
