import { useEffect, useRef } from 'react'
import type { DesignRevision } from '../mission-types'
import { drawPoster, type Layer } from './poster-render'
import s from './Design.module.css'

export function Poster({ design, selected, choose }: { design: DesignRevision; selected?: Layer; choose?: (layer: Layer) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => { if (canvas.current) drawPoster(canvas.current, design, selected) }, [design, selected])
  return <canvas ref={canvas} className={s.poster} role="img" aria-label={[design.title, design.subtitle, design.action].filter(Boolean).join(' · ')}
    onClick={choose ? event => {
      const box = event.currentTarget.getBoundingClientRect()
      const y = (event.clientY - box.top) / box.height
      choose(y > .83 ? 'action' : y > .68 ? 'subtitle' : y > .32 ? 'title' : 'background')
    } : undefined} />
}
