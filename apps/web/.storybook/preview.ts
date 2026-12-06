import type { Preview } from '@storybook/react-vite'
import { createElement, useEffect } from 'react'
import { applyTheme, type ThemeChoice } from '../src/brisa/theme'
import '../src/brisa/global.css'

const preview: Preview = {
  initialGlobals: { theme: 'system' },
  globalTypes: { theme: { description: 'Tema de Brisa', toolbar: { icon: 'circlehollow', items: [
    { value: 'system', title: 'Sistema' }, { value: 'light', title: 'Claro' }, { value: 'dark', title: 'Oscuro' },
  ], dynamicTitle: true } } },
  decorators: [(Story, context) => createElement(ThemeStory, { choice: context.globals.theme as ThemeChoice, children: createElement(Story) })],
  parameters: {
    layout: 'fullscreen',
    a11y: { test: 'error' },
    viewport: { options: {
      desktop: { name: 'Escritorio · 1440 × 900', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
      mobile: { name: 'Móvil · 390 × 844', styles: { width: '390px', height: '844px' }, type: 'mobile' },
    } },
  },
}
function ThemeStory({ choice, children }: { choice: ThemeChoice; children: React.ReactNode }) {
  useEffect(() => {
    applyTheme(choice)
    const media = matchMedia('(prefers-color-scheme:dark)')
    const update = () => { if (choice === 'system') applyTheme(choice) }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [choice])
  return children
}
export default preview
