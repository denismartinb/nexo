import { chromium, type Browser } from 'playwright'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { renderPdf } from '../../packages/pdf/render.ts'
import type { PdfSpec } from '../../packages/contracts/src/artifacts.ts'

const require = createRequire(import.meta.url)
const paged = readFileSync(resolve(dirname(require.resolve('pagedjs')), '../dist/paged.polyfill.js'), 'utf8')
const fontDir = process.env.NEXO_PDF_FONT_DIR ?? resolve(import.meta.dirname, '../../apps/web/src/fonts')
const font = (family: string, file: string, weight: number) => `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(resolve(fontDir,file)).toString('base64')}) format('woff2')}`
const fonts = font('Inter','inter-latin-400-normal.woff2',400) + font('Inter','inter-latin-600-normal.woff2',600) + font('Inter Tight','inter-tight-latin-600-normal.woff2',600)
let browser: Promise<Browser> | undefined
let active = 0
export function previewHtml(spec: PdfSpec, title: string) {
  const html = renderPdf(spec,title,fonts)
  // The receiver validates event.source against its own opaque iframe.
  const bridge = `window.PagedConfig={auto:false}; window.addEventListener('DOMContentLoaded',async()=>{await document.fonts.ready;await new Paged.Previewer().preview();document.querySelectorAll('.pagedjs_page').forEach((page,i)=>{page.dataset.page=String(i+1)});const pages=document.querySelectorAll('.pagedjs_page');const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)parent.postMessage({type:'nexo.pdf.page',page:Number(entry.target.dataset.page),total:pages.length},'*')},{threshold:.35});pages.forEach(page=>observer.observe(page));document.addEventListener('click',event=>{const block=event.target.closest('[data-block-id]');if(!block)return;document.querySelectorAll('[data-selected]').forEach(b=>b.removeAttribute('data-selected'));block.dataset.selected='true';parent.postMessage({type:'nexo.pdf.select',blockId:block.dataset.blockId,page:Number(block.closest('[data-page]')?.dataset.page||1),label:block.innerText.trim().slice(0,65)},'*')})});`
  return html.replace('</head>', '<script>' + bridge + '</script><script>' + paged.replaceAll('</script', '<\\/script') + '</script></head>')
}
export async function render(spec: PdfSpec, title: string) {
  if(active >= 3) throw new Error('busy')
  active++
  let context
  try {
    browser ??= chromium.launch({headless:true, executablePath: process.env.NEXO_CHROMIUM || undefined})
    const engine = await browser.catch(error => { browser=undefined; throw error })
    context = await engine.newContext({ javaScriptEnabled:true })
    await context.route('**/*', route => /^(data:|about:)/.test(route.request().url()) ? route.continue() : route.abort())
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    await page.setContent(renderPdf(spec,title,fonts),{waitUntil:'load'})
    await page.evaluate(() => { (window as unknown as {PagedConfig:object}).PagedConfig={auto:false} })
    await page.addScriptTag({content:paged})
    await page.evaluate(async () => { await document.fonts.ready; await (window as unknown as {Paged:{Previewer:new()=>{preview:()=>Promise<void>}}}).Paged.Previewer.prototype.preview.call(new (window as any).Paged.Previewer()) })
    return await page.pdf({format:spec.size, landscape:spec.orientation==='landscape',printBackground:true,preferCSSPageSize:true,tagged:true,outline:true})
  } finally { await context?.close(); active-- }
}
export async function closeRenderer(){const current=browser;browser=undefined;if(current)await(await current).close()}
