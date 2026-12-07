import { useLayoutEffect } from 'react'

/** Safari pans the visual viewport as well as resizing it for the keyboard. */
export function useVisualViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    let frame = 0
    let baseline = viewport?.height ?? window.innerHeight
    let keyboardOpen = false
    const update = () => {
      const normalScale = viewport?.scale === 1
      const root = document.documentElement
      const height = normalScale ? viewport.height : window.innerHeight
      const editing = document.activeElement?.matches('textarea,input,[contenteditable="true"]')
      if (!editing && !keyboardOpen) baseline = height
      keyboardOpen = !!normalScale && !!(editing || keyboardOpen) && baseline - height > 120
      root.toggleAttribute('data-brisa-keyboard', keyboardOpen)
      root.style.setProperty('--br-viewport-height', height + 'px')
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
      document.documentElement.removeAttribute('data-brisa-keyboard')
    }
  }, [])
}
