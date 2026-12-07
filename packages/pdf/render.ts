import { createElement as h, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import type { PdfSpec, PdfBlock, DocNode } from '../contracts/src/artifacts.ts'

const css = readFileSync(new URL('./print.css', import.meta.url), 'utf8')
const cell = (value: string, index: number, heading = false) => h(heading ? 'th' : 'td', { key: index }, value)
function blockContent(block: PdfBlock, spec: PdfSpec): ReactNode {
  switch (block.type) {
    case 'cover': return [h('small', { key: 'e' }, block.eyebrow), h('h1', { key: 'h' }, block.title), h('p', { key: 'p' }, block.subtitle), h('footer', { key: 'f' }, 'Preparado con Nexo')]
    case 'section_header': return [h('span', { key: 'n' }, block.number + ' · ' + block.title), h('span', { key: 'b' }, spec.brand?.name)]
    case 'heading': return h('h2', null, block.text)
    case 'paragraph': return h('p', null, block.text)
    case 'kpis': case 'callouts': return block.items.map((item, index) => h('div', { key: index, className: 'accent' in item && item.accent ? 'accent' : undefined },
      h('strong', { className: 'figure' }, item.value), h('span', { className: 'label' }, item.label)))
    case 'table': return h('table', null, h('thead', null, h('tr', null, block.columns.map((value, index) => cell(value, index, true)))),
      h('tbody', null, block.rows.map((row, index) => h('tr', { key: index }, row.map((value, n) => cell(value, n))))),
      block.totalRow && h('tfoot', null, h('tr', null, block.totalRow.map((value, n) => cell(value, n)))))
    case 'bar_chart': { const max = Math.max(1, ...block.bars.map(bar => bar.value)); return [h('h3', { key: 'h' }, block.title), h('div', { className: 'bars', key: 'b' },
      block.bars.map((bar, index) => h('div', { key: index, className: 'bar' }, h('i', { className: bar.highlight ? 'accent' : undefined,
        style: { height: Math.max(0, bar.value / max * 90) + '%' }, role: 'img', 'aria-label': bar.label + ': ' + bar.value }), h('span', null, bar.label))))] }
    case 'toc': return spec.blocks.filter(item => item.type === 'section_header').map((item, index) => h('a', { key: item.id, href: '#' + item.id },
      h('b', null, String(index + 1).padStart(2, '0')), item.type === 'section_header' ? item.title : ''))
    case 'image': return /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(block.url) ? h('figure', null, h('img', { src: block.url, alt: block.caption ?? '' }), h('figcaption', null, block.caption)) : null
    case 'page_break': return null
  }
}
export function renderPdf(spec: PdfSpec, title: string, fonts = '') {
  const main = h('main', { 'data-palette': spec.palette, 'data-template': spec.template }, h('div', { className: 'footer-string' }, spec.footer),
    ...spec.blocks.map(block => h('section', { key: block.id, id: block.id, 'data-block-id': block.id, className: block.type }, blockContent(block, spec))))
  const page = `@page {size:${spec.size} ${spec.orientation}}.cover{height:${spec.orientation==='landscape'?(spec.size==='Letter'?215.9:210):(spec.size==='Letter'?279.4:297)}mm}`
  return '<!doctype html>' + renderToStaticMarkup(h('html', { lang: 'es' }, h('head', null,
    h('meta', { charSet: 'utf-8' }), h('title', null, title), h('meta', { name: 'author', content: spec.brand?.name ?? 'Nexo' }),
    h('meta', { name: 'creator', content: 'Nexo' }), h('style', { dangerouslySetInnerHTML: { __html: css + page + fonts } })), h('body', null, main)))
}
export function patchPdf(spec: PdfSpec, blockId: string, block: PdfBlock): PdfSpec {
  if (block.id !== blockId || !spec.blocks.some(item => item.id === blockId)) throw new Error('Bloque inexistente.')
  return { ...spec, blocks: spec.blocks.map(item => item.id === blockId ? structuredClone(block) : item) }
}
export function pdfToDocument(spec: PdfSpec): DocNode {
  const text = (value: string): DocNode[] => value ? [{ type: 'text', text: value }] : []
  return { type: 'doc', content: spec.blocks.flatMap((block): DocNode[] => {
    if (block.type === 'page_break') return []
    if (block.type === 'table') return [block.columns, ...block.rows, ...(block.totalRow ? [block.totalRow] : [])].map(row => ({ type: 'paragraph', content: text(row.join(' · ')) }))
    if (block.type === 'kpis' || block.type === 'callouts') return block.items.map(item => ({ type: 'paragraph', content: text(item.value + ' — ' + item.label) }))
    if (block.type === 'toc') return []
    if(block.type==='image')return [{type:'image',attrs:{src:block.url,alt:block.caption??''}}]
    if(block.type==='bar_chart')return [{type:'heading',attrs:{level:2},content:text(block.title)},...block.bars.map(bar=>({type:'paragraph',content:text(bar.label+': '+bar.value)}))]
    const value = block.type === 'cover' ? block.title : block.type === 'section_header' ? block.title : block.text
    return [{ type: block.type === 'paragraph' ? 'paragraph' : 'heading', ...(block.type === 'paragraph' ? {} : { attrs: { level: block.type === 'cover' ? 1 : 2 } }), content: text(value) }]
  }) }
}
