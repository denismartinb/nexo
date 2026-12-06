import type { Preview } from '@storybook/react-vite'
import '../src/brisa/global.css'

const preview: Preview = {
  parameters: {
    layout: 'fullscreen',
    a11y: { test: 'error' },
    viewport: { options: {
      desktop: { name: 'Escritorio · 1440 × 900', styles: { width: '1440px', height: '900px' }, type: 'desktop' },
      mobile: { name: 'Móvil · 390 × 844', styles: { width: '390px', height: '844px' }, type: 'mobile' },
    } },
  },
}
export default preview
