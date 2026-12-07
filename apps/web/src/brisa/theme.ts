export type ThemeChoice = 'system' | 'light' | 'dark'
export type Palette = 'brisa' | 'grafito' | 'musgo'
export function savedPalette(): Palette {
  try { const value = localStorage.getItem('nexo.palette'); if (value === 'grafito' || value === 'musgo') return value } catch {}
  return 'brisa'
}
export function applyPalette(palette: Palette) {
  document.documentElement.dataset.palette = palette
  try { localStorage.setItem('nexo.palette', palette) } catch {}
  applyTheme(savedTheme())
  window.dispatchEvent(new Event('nexo:theme'))
}
const choices: readonly string[] = ['system', 'light', 'dark']
export function savedTheme(): ThemeChoice {
  try { const value = localStorage.getItem('nexo.theme'); if (value && choices.includes(value)) return value as ThemeChoice } catch {}
  return 'system'
}
export function applyTheme(choice: ThemeChoice) {
  const theme = choice === 'system' ? matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light' : choice
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--nx-ground').trim())
  try { localStorage.setItem('nexo.theme', choice) } catch {}
}
export function startTheme() {
  document.documentElement.dataset.palette = savedPalette()
  applyTheme(savedTheme())
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { if (savedTheme() === 'system') applyTheme('system') })
  window.addEventListener('storage', event => { if (event.key === 'nexo.theme') applyTheme(savedTheme()); if (event.key === 'nexo.palette') applyPalette(savedPalette()) })
}
