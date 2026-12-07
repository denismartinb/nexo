import { useEffect, useState, useSyncExternalStore } from 'react'
import { copy } from '../copy/es'

const examples = ['Resume las noticias de hoy', 'Diseña un cartel para mi tienda', 'Compara los precios en una tabla', 'Recuérdame revisar los pedidos']
const preference = '(prefers-reduced-motion: reduce)'
const reducedMotion = () => matchMedia(preference).matches
const subscribe = (notify: () => void) => {
  const media = matchMedia(preference)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

export function useComposerExample(active: boolean) {
  const reduce = useSyncExternalStore(subscribe, reducedMotion)
  const [position, setPosition] = useState({ example: -1, length: 0 })
  const text = examples[position.example]
  useEffect(() => {
    if (!active || reduce) return
    const complete = !!text && position.length === text.length
    const timer = window.setTimeout(() => setPosition(complete || !text
      ? { example: (position.example + 1) % examples.length, length: 1 }
      : { ...position, length: position.length + 1 }), !text ? 1400 : complete ? 2400 : 65)
    return () => window.clearTimeout(timer)
  }, [active, reduce, position, text])
  return !active || reduce || !text ? copy.ask + '…' : text.slice(0, position.length)
}
