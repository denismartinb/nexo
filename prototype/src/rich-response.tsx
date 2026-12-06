import { richBlocks } from './rich-content'

export function RichResponse({ text }: { text: string }) {
  return <div className="rich-response">{richBlocks(text).map((block, i) => {
    if (block.kind === 'table') return <div className="rich-table" key={i} tabIndex={0} role="region" aria-label="Tabla de la respuesta"><table>
      <thead><tr>{block.headings.map((cell, j) => <th key={j} scope="col">{cell}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, j) => <tr key={j}>{row.map((cell, k) => <td key={k}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
    return block.kind === 'heading' ? <h3 key={i}>{block.text}</h3> : <p key={i}>{block.text}</p>
  })}</div>
}

export function BarChart({ title, points }: { title: string; points: { label: string; value: number }[] }) {
  const max = Math.max(1, ...points.map(point => point.value))
  return <figure className="rich-chart"><figcaption>{title}</figcaption><ul>{points.map(({ label, value }) =>
    <li key={label}><span>{label}</span><meter min={0} max={max} value={value}>{value}</meter><strong>{value}</strong></li>)}</ul></figure>
}
