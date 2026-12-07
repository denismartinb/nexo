import { Fragment, lazy, memo, Suspense, useState } from 'react'
import { richBlocks } from './rich-content'
import { safeLink } from './rich-data'
const RichTable = lazy(() => import('./rich-table').then(module => ({ default: module.RichTable })))

function Inline({ text, links }: { text: string; links: boolean }) {
  return <>{text.split(/(\[[^\]]{1,200}\]\(https:\/\/[^\s)]{1,2048}\)|\*\*[^*\n]{1,500}\*\*|`[^`\n]{1,500}`)/g).map((part, index) => {
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(part)
    if (link) return links && safeLink(link[2]) ? <a key={index} href={safeLink(link[2])} target="_blank" rel="noopener noreferrer">{link[1]} ↗</a> : <Fragment key={index}>{link[1]} ({link[2]})</Fragment>
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    return <Fragment key={index}>{part}</Fragment>
  })}</>
}

const missionImagePath = /^\/v1\/missions\/[a-zA-Z0-9_-]{1,128}\/images\/[a-f0-9]{64}$/

function ResultImage({ url, alt, missionId }: { url: string; alt: string; missionId?: string }) {
  const [failed, setFailed] = useState(false)
  if (missionImagePath.test(url)) {
    return <figure className="rich-image">{failed ? <p>No se pudo cargar esta imagen.</p> : <img src={url} loading="lazy" decoding="async" alt={alt || 'Imagen generada'} onError={() => setFailed(true)} />}<figcaption>{alt ? <span>{alt} · </span> : null}<a href={url} download="imagen-nexo.png">Descargar imagen</a></figcaption></figure>
  }
  if (!missionId || !safeLink(url)) return <p>{alt}</p>
  return <figure className="rich-image">{failed ? <p>No se pudo cargar esta imagen.</p> : <img src={`/v1/missions/${missionId}/media?url=${encodeURIComponent(url)}`} loading="lazy" decoding="async" alt={alt || 'Imagen del resultado'} onError={() => setFailed(true)} />}<figcaption><a href={safeLink(url)} target="_blank" rel="noopener noreferrer">{alt || 'Ver imagen original'} ↗</a></figcaption></figure>
}

export const RichResponse = memo(function RichResponse({ text, interactive = false, missionId, reportView }: { text: string; interactive?: boolean; missionId?: string; reportView?: 'table' | 'chart' }) {
  const clickableLinks = interactive || !!missionId
  return <div className="rich-response">{richBlocks(text).map((block, i) => {
    if (block.kind === 'table') return interactive ? <Suspense key={i} fallback={<p role="status">Preparando la comparación…</p>}><RichTable headings={block.headings} rows={block.rows} reportView={reportView} /></Suspense> : <div className="rich-table" key={i}><table>
      <thead><tr>{block.headings.map((cell, j) => <th key={j} scope="col">{cell}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, j) => <tr key={j}>{row.map((cell, k) => <td key={k}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
    if (block.kind === 'list') {
      const List = block.ordered ? 'ol' : 'ul'
      return <List key={i}>{block.items.map((item, index) => <li key={index}><Inline text={item} links={clickableLinks} /></li>)}</List>
    }
    if (block.kind === 'code') return <pre key={i} className="rich-code"><code>{block.text}</code></pre>
    if (block.kind === 'image') return missionImagePath.test(block.url) || (interactive && missionId) ? <ResultImage key={`${i}:${block.url}`} url={block.url} alt={block.alt} missionId={missionId} /> : <p key={i}>{block.alt || 'Imagen incluida en el resultado'}</p>
    return block.kind === 'heading' ? <h3 key={i}><Inline text={block.text} links={clickableLinks} /></h3> : <p key={i}><Inline text={block.text} links={clickableLinks} /></p>
  })}</div>
})

export function BarChart({ title, points }: { title: string; points: { label: string; value: number }[] }) {
  const max = Math.max(1, ...points.map(point => point.value))
  return <figure className="rich-chart"><figcaption>{title}</figcaption><ul>{points.map(({ label, value }) =>
    <li key={label}><span>{label}</span><meter min={0} max={max} value={value}>{value}</meter><strong>{value}</strong></li>)}</ul></figure>
}
