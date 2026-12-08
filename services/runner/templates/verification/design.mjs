// Nexo P23 · Diseño: comprobaciones deterministas de la rúbrica (objetivos táctiles de 44 px, tipografía del sistema,
// modo claro y oscuro) y un escáner que impide fuentes, logotipos, recursos y nombres de marcas reales (Apple en
// particular: la guía se inspira en sus principios, nunca en sus recursos). Lo usa browser-audit.mjs con `--design`.
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'

export const MIN_TARGET = 44
// Primera familia admitida: la del sistema. Las demás pueden ir detrás como reserva.
export const SYSTEM_FONTS = ['system-ui', '-apple-system', 'blinkmacsystemfont', 'ui-sans-serif', 'ui-serif', 'ui-rounded', 'ui-monospace']

/** En la página: objetivos táctiles pequeños (solo móvil), fuentes descargadas o no del sistema y apariencia. */
export async function pageDesign(page, { mobile }) {
  return page.evaluate(({ mobile, min, systemFonts }) => {
    const problems = []
    const visible = el => {
      const style = getComputedStyle(el), rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && !el.closest('[hidden],[inert],[aria-hidden="true"]')
    }
    const name = el => (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('name') || el.tagName.toLowerCase()).trim().replace(/\s+/g, ' ').slice(0, 40)
    if (mobile) {
      const small = []
      const selector = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=switch], [role=radio], [tabindex]:not([tabindex="-1"])'
      for (const el of document.querySelectorAll(selector)) {
        if (!visible(el)) continue
        // Un enlace dentro de un párrafo de texto es texto, no un botón: queda fuera (WCAG 2.5.8, excepción en línea).
        if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement &&
          [...el.parentElement.childNodes].some(node => node !== el && node.nodeType === 3 && node.textContent.trim())) continue
        let { width, height } = el.getBoundingClientRect()
        // Casillas y radios cuentan con su etiqueta, que también recibe el toque.
        const labels = el.labels ? [...el.labels] : []
        for (const label of labels) { const r = label.getBoundingClientRect(); width = Math.max(width, r.width); height = Math.max(height, r.height) }
        if (width + 0.5 < min || height + 0.5 < min) small.push(`«${name(el)}» ${Math.round(width)}×${Math.round(height)} px`)
      }
      if (small.length) problems.push(`Diseño · objetivos de ${min} px: ${small.length} controles más pequeños en móvil: ${small.slice(0, 6).join('; ')}${small.length > 6 ? '…' : ''}.`)
    }
    const downloaded = [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replace(/["']/g, ''))
    if (downloaded.length) problems.push(`Diseño · tipografía: fuentes descargadas (${[...new Set(downloaded)].slice(0, 4).join(', ')}); usa la del sistema.`)
    for (const el of [document.body, document.querySelector('h1'), document.querySelector('button')]) {
      if (!el) continue
      const first = getComputedStyle(el).fontFamily.split(',')[0].trim().replace(/["']/g, '').toLowerCase()
      if (!systemFonts.includes(first)) {
        problems.push(`Diseño · tipografía: «${el.tagName.toLowerCase()}» empieza por «${first}»; la primera familia debe ser la del sistema (system-ui).`)
        break
      }
    }
    // Apariencia: fondo y texto efectivos (el primer fondo no transparente hacia arriba).
    const solid = el => { for (let node = el; node; node = node.parentElement) { const bg = getComputedStyle(node).backgroundColor; if (bg && !/rgba\(.*,\s*0\)$|transparent/.test(bg)) return bg } return 'rgb(255, 255, 255)' }
    const main = document.querySelector('main') ?? document.body
    return { problems, appearance: { background: solid(main), color: getComputedStyle(main).color } }
  }, { mobile, min: MIN_TARGET, systemFonts: SYSTEM_FONTS })
}

/** Modo oscuro: con `prefers-color-scheme: dark` el fondo o el texto deben cambiar. */
export function darkModeProblems(light, dark) {
  return light.background === dark.background && light.color === dark.color
    ? ['Diseño · modo oscuro: la app se ve igual con el sistema en oscuro; añade estilos con prefers-color-scheme: dark.'] : []
}

// ─── Escáner de marcas ─────────────────────────────────────────────────────────────────────────────────────────────

const TEXT = /\.(html?|css|scss|[cm]?[jt]sx?|svg|json|webmanifest)$/i
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.nexo-audit'])
const SKIP_FILES = new Set(['package.json', 'package-lock.json', 'tsconfig.json', 'nexo-flow.json', 'nexo-data.json'])
// Usos técnicos estándar de la web que no muestran la marca: la palabra clave de la fuente del sistema y las etiquetas
// de icono y pantalla completa que leen los navegadores móviles.
const ALLOWED = [/-apple-system/g, /apple-touch-(?:icon|startup-image)[\w-]*/g, /apple-mobile-web-app-[\w-]+/g, /\bisIOS\b|\bIS_IOS\b/g]
const BRAND_FONT = /\b(SF[ -]?Pro(?:[ -](?:Display|Text|Rounded))?|SF[ -]?Compact|SF[ -]?Mono|SF[ -]?Arabic|San[ -]?Francisco|New[ -]?York)\b/i
const BRAND_WORD = /\b(Apple|iPhone|iPad|iPadOS|iOS|macOS|watchOS|visionOS|SF Symbols|App Store|Cupertino)\b/
const BRAND_FILE = /(?:^|[/_.-])(?:sf-?pro|sfpro|sf-?compact|sf-?mono|san-?francisco|new-?york|apple(?:-?logo)?|iphone|ipad|ios|macos)(?:[/_.-]|$)/i
const FONT_CONTEXT = /font-family\s*:[^;{}]*|fontFamily\s*:\s*(?:'[^']*'|"[^"]*"|`[^`]*`)|@font-face\s*{[^}]*}|src\s*:\s*url\([^)]*\)/gi

const stripComments = (text, file) => /\.(html?|svg)$/i.test(file)
  ? text.replace(/<!--[\s\S]*?-->/g, '')
  : text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1')

/** Revisa un archivo de la fuente. Devuelve problemas legibles con la ruta y lo encontrado. */
export function brandProblemsIn(file, text) {
  const problems = []
  if (BRAND_FILE.test(file) && !/apple-touch-(?:icon|startup-image)/i.test(file)) problems.push(`Marca: el archivo «${file}» lleva el nombre de una marca o fuente de Apple; usa recursos propios.`)
  if (text === undefined) return problems
  let body = stripComments(text, file)
  if (body.includes('')) problems.push(`Marca: «${file}» usa el logotipo de Apple (U+F8FF).`)
  if (/https?:\/\/[\w.-]*apple\.com/i.test(body)) problems.push(`Marca: «${file}» enlaza recursos de apple.com.`)
  for (const context of body.match(FONT_CONTEXT) ?? []) {
    const font = BRAND_FONT.exec(context.replace(/-apple-system/g, ''))
    if (font) { problems.push(`Marca: «${file}» usa la fuente «${font[1]}»; usa system-ui.`); break }
  }
  for (const pattern of ALLOWED) body = body.replace(pattern, '')
  const word = BRAND_WORD.exec(body)
  if (word) problems.push(`Marca: «${file}» menciona «${word[1]}»; la interfaz no nombra ni imita marcas reales.`)
  return problems
}

/** Recorre la fuente del proyecto (sin dependencias ni build). */
export async function brandScan(root) {
  const problems = []
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) await walk(join(dir, entry.name)); continue }
      if (!entry.isFile() || SKIP_FILES.has(entry.name) || /\.test\.|\.config\./.test(entry.name)) continue
      const path = join(dir, entry.name), file = relative(root, path)
      problems.push(...brandProblemsIn(file, TEXT.test(entry.name) ? await readFile(path, 'utf8') : undefined))
    }
  }
  await walk(root)
  return problems.slice(0, 10)
}
