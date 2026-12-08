import type { Ficha, FichaSection } from '@nexo/contracts'
import { fichaTitles } from '../../../../packages/contracts/src/ficha'
import type { Mission } from '../mission-types'
import { ApprovalCard } from '../ui/ApprovalCard'
import { CredentialCard } from '../ui/CredentialCard'
import { ArtifactCards } from '../artifact/ArtifactCards'
import type { MissionActions } from '../ui/MissionBlock'
import s from './ficha.module.css'

const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 })
const icons: Record<string, string> = { flights: '✈', hotel: '▤', itinerary: '◇', dinner: '♧', docs: '▧', venue: '◉', guests: '♙', sheet: '▦' }
const finalActions: Record<Ficha['template'], string[]> = {
  trip: ['Al calendario', 'Compartir'], purchase: ['Comprar', 'Vigilar precio'], paperwork: ['Enviar'],
  event: ['Enviar invitaciones'], report: [],
}

function SectionBody({ section, missionId, change, openArtifact }: {
  section: FichaSection; missionId: string; change?: (text: string) => void; openArtifact: (id: string) => void
}) {
  const { body } = section
  switch (body.type) {
    case 'skeleton': return <div className={s.skeleton} role="status"><i aria-hidden="true" /><i aria-hidden="true" /><small>{body.phrase}</small></div>
    case 'text': return <p>{body.text}</p>
    case 'options': return <><ul className={s.options}>{body.items.map(({ label, value, note, recommended }, i) =>
      <li key={i} data-highlight={recommended}><span>{label}{note && <small>{note}</small>}</span><span>{value}</span></li>)}</ul>
      {body.footnote && <small>{body.footnote}</small>}</>
    case 'chips': return <div className={s.chips}>{body.items.map(({ label, on }) => <button type="button" className="button secondary"
      key={label} aria-pressed={on} disabled={!change} onClick={() => change?.((on ? 'Quita' : 'Añade') + ' el criterio «' + label + '» y actualiza los resultados.')}>{label}</button>)}</div>
    case 'table': return <div className={s.table}><table><thead><tr>{body.columns.map((column, i) => <th key={i} scope="col">{column}</th>)}</tr></thead>
      <tbody>{body.rows.map((row, index) => <tr key={index} data-highlight={index === body.highlightRow}>{row.map((cell, i) => <td key={i}>{cell}</td>)}</tr>)}</tbody></table></div>
    case 'media': return <figure className={s.media}>{body.imageUrl && <img alt="" loading="lazy"
      src={'/v1/missions/' + encodeURIComponent(missionId) + '/media?url=' + encodeURIComponent(body.imageUrl)} />}<figcaption>{body.caption}</figcaption></figure>
    case 'artifact': return <button type="button" className="button secondary" onClick={() => openArtifact(body.artifactId)}>Abrir archivo</button>
  }
}

export function FichaView({ ficha, mission, edit, send, openArtifact, actions }: {
  ficha: Ficha; mission: Mission; edit: (section: FichaSection) => void; send?: (text: string) => void; openArtifact: (id: string) => void
  actions: Pick<MissionActions, 'busy' | 'resolveAttention'>
}) {
  const complete = mission.state === 'completed'
  const pending = mission.f1?.attention ?? []
  const attentionFor = (section: FichaSection) => pending.filter(item => item.stepId === section.key)
  const sections = [...ficha.sections].sort((a, b) => Number(!!attentionFor(b).length) - Number(!!attentionFor(a).length))
  const spent = ficha.sections.reduce((sum, section) => sum + (section.body.type === 'options' ?
    section.body.items.find(item => item.recommended)?.cents ?? 0 : 0), 0)
  const meter = ficha.counter ? { value: ficha.counter.done, max: ficha.counter.total,
    text: ficha.counter.done + ' de ' + ficha.counter.total + ' ' + ficha.counter.unit }
    : ficha.capCents ? { value: spent, max: ficha.capCents, text: money.format(spent / 100) + ' de ' + money.format(ficha.capCents / 100) } : undefined
  return <section className={s.view} aria-label={fichaTitles[ficha.template]}>
    <p className={s.eyebrow}>{[...ficha.facts, complete ? 'Listo' : pending.length ? 'Espera tu OK' : 'En marcha'].join(' · ')}</p>
    <h1>{ficha.title}</h1>
    {!!ficha.assumptions?.length && <ul className={s.assumptions} aria-label="Supuestos">
      {ficha.assumptions.map(item => <li key={item.key}><b>{item.label}:</b> {item.value}</li>)}
      <li className={s.hint}>¿Algo distinto? Dímelo abajo y lo cambio.</li>
    </ul>}
    {meter && <div className={s.meter}><progress aria-label="Avance de la ficha" value={meter.value} max={meter.max} /><span>{meter.text}</span></div>}
    {sections.map(section => <article className={s.section} key={section.key} aria-label={section.title} data-waiting={!!attentionFor(section).length}>
      <header><span aria-hidden="true">{icons[section.key] ?? '◇'}</span><h3>{section.title}</h3>
        {section.meta && <small>{section.meta}</small>}
        {attentionFor(section).length ? <small className={s.gate}>Necesita tu OK</small> :
          <span className={s.state} aria-label={section.state === 'done' ? 'Hecho' : section.state === 'working' ? 'En curso' :
            section.state === 'skipped' ? 'Omitido' : section.state === 'failed' ? 'No completado' : 'Pendiente'}>
            {section.state === 'done' ? '✓' : section.state === 'working' ? '◌' : section.state === 'failed' ? '!' : section.state === 'skipped' ? '–' : '○'}</span>}</header>
      <SectionBody section={section} missionId={mission.id} change={send} openArtifact={openArtifact} />
      {!mission.readOnly && (attentionFor(section).length ? attentionFor(section).map(item =>
        item.kind === 'credential' ? <CredentialCard key={item.id} item={item} /> :
          <ApprovalCard key={item.id} item={item} actions={actions} />) :
        <button type="button" className={s.change} onClick={() => edit(section)}>Cambiar {section.title.toLocaleLowerCase('es')}</button>)}
    </article>)}
    {complete && <ArtifactCards missionId={mission.id} revision={mission.events.length} />}
    {complete && send && finalActions[ficha.template].length > 0 && <div className={s.chips}>{finalActions[ficha.template].map(action => <button type="button" className="button secondary"
      key={action} onClick={() => send('Desde la ficha: ' + action + '. Pídeme el OK antes de cualquier acción externa.')}>{action}</button>)}</div>}
  </section>
}
