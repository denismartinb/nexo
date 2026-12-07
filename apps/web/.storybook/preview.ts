import type { Preview } from '@storybook/react-vite'
import { createElement, useEffect } from 'react'
import { applyPalette, applyTheme, type Palette, type ThemeChoice } from '../src/brisa/theme'
import '../src/brisa/global.css'

const preview: Preview = {
  initialGlobals: { theme: 'system', palette: 'brisa' },
  globalTypes: { theme: { description: 'Tema de Brisa', toolbar: { icon: 'circlehollow', items: [
    { value: 'system', title: 'Sistema' }, { value: 'light', title: 'Claro' }, { value: 'dark', title: 'Oscuro' },
  ], dynamicTitle: true } }, palette: { description: 'Paleta', toolbar: { icon: 'paintbrush', items: ['brisa', 'grafito', 'musgo'], dynamicTitle: true } } },
  decorators: [(Story, context) => createElement(ThemeStory, { choice: context.globals.theme as ThemeChoice, palette: context.globals.palette as Palette, children: createElement(Story) })],
  parameters: {
    layout: 'fullscreen',
    a11y: { test: 'error' },
    viewport: { options: {
      desktop: { name: 'Escritorio · 1440 × 900', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
      mobile: { name: 'Móvil · 390 × 844', styles: { width: '390px', height: '844px' }, type: 'mobile' },
    } },
  },
}
function ThemeStory({ choice, palette, children }: { choice: ThemeChoice; palette: Palette; children: React.ReactNode }) {
  useEffect(() => {
    applyPalette(palette); applyTheme(choice)
    const media = matchMedia('(prefers-color-scheme:dark)')
    const update = () => { if (choice === 'system') applyTheme(choice) }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [choice, palette])
  return children
}
export default preview
