import { useEffect } from 'react'

/** Safari pans the visual viewport as well as resizing it for the keyboard. */
export function useVisualViewport() {
  useEffect(() => {
    const viewport = window.visualViewport
    let frame = 0
    const update = () => {
      const normalScale = viewport?.scale === 1
      const root = document.documentElement
      root.style.setProperty('--br-viewport-height', (normalScale ? viewport.height : window.innerHeight) + 'px')
      root.style.setProperty('--br-viewport-top', (normalScale ? viewport.offsetTop : 0) + 'px')
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update) }
    update()
    viewport?.addEventListener('resize', schedule)
    viewport?.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      viewport?.removeEventListener('resize', schedule)
      viewport?.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      document.documentElement.style.removeProperty('--br-viewport-height')
      document.documentElement.style.removeProperty('--br-viewport-top')
    }
  }, [])
}
