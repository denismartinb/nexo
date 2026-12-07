import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { request, sessionUserKey } from '../client'
import { deliverablesPath, type DeliverableKind, type DeliverableRef, type DeliverableView } from '../deliverable-contract'
import { DeliverableContent } from './DeliverableContent'
import { selectedProjectVersion } from '../project-artifact'
import s from './Deliverables.module.css'
import { ArtifactCards } from '../artifact/ArtifactCards'

const labels: Record<DeliverableKind, string> = { document: 'Documento', table: 'Tabla', chart: 'Gráfico', slides: 'Presentación' }

export function DeliverableCards({ missionId, revision, finalIds, open }: { missionId: string; revision: number; finalIds: string[]; open: (ref: DeliverableRef) => void }) {
  const artifacts = useQuery({ queryKey: ['deliverables', sessionUserKey(), missionId, revision],
    queryFn: ({ signal }) => request<DeliverableRef[]>(deliverablesPath(missionId).slice(4), { signal }),
  })
  const ref = Array.isArray(artifacts.data) ? artifacts.data.slice().reverse().find(item => finalIds.includes(item.id)) : undefined
  if (!ref) return <ArtifactCards missionId={missionId} revision={revision}/>
  const action = { document: 'Abrir documento', table: 'Abrir tabla', chart: 'Ver gráfico', slides: 'Abrir presentación' }[ref.kind]
  return <><ArtifactCards missionId={missionId} revision={revision}/><div className={s.cards}><button type="button" className={s.card} aria-label={action} onClick={() => open(ref)}>
    <span>{labels[ref.kind]}</span><strong>{ref.title}</strong><span>{action} ↗</span>
  </button></div></>
}

export function DeliverableCanvas({ missionId, id, revision }: { missionId: string; id: string; revision: number }) {
  const [picked, setPicked] = useState<number>()
  const [share, setShare] = useState<{ version: number; url?: string; error?: string; busy?: boolean }>()
  const path = deliverablesPath(missionId) + '/' + id
  const base = ['deliverable', sessionUserKey(), missionId, id, revision]
  const versions = useQuery({ queryKey: [...base, 'versions'],
    queryFn: ({ signal }) => request<DeliverableRef[]>(path.slice(4) + '/versions', { signal }),
  })
  const selected = selectedProjectVersion(versions.data ?? [], picked ?? null)
  const current = useQuery({ queryKey: [...base, selected], enabled: selected !== undefined,
    queryFn: ({ signal }) => request<DeliverableView>(path.slice(4) + '?version=' + selected, { signal }),
  })
  async function shareVersion(version: number) {
    setShare({ version, busy: true })
    try {
      const { url } = await request<{ url: string }>(path.slice(4) + '/share?version=' + version, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      })
      setShare({ version, url })
    } catch {
      setShare({ version, error: 'No se pudo crear el enlace.' })
    }
  }
  if (versions.isError || current.isError) return <p role="alert">No hemos podido abrir este entregable.</p>
  const value = current.data
  if (!value) return <p role="status">Abriendo el entregable…</p>
  return <article className={s.panel}>
    <div><p className={s.eyebrow}>{labels[value.kind]}</p><h2>{value.title}</h2></div>
    <div className={s.tools}>
      <label>Versión <select value={value.version} onChange={event => { setPicked(Number(event.target.value)); setShare(undefined) }}>
        {versions.data?.map(ref => <option key={ref.version} value={ref.version}>{ref.version}</option>)}
      </select></label>
      {value.exports.map(ext => <a key={ext} className="button" href={path + '/download?version=' + value.version + '&format=' + ext}>{ext.toUpperCase()}</a>)}
      <button className="button" disabled={share?.busy} onClick={() => setShare({ version: value.version })}>Compartir</button>
    </div>
    {share?.version === value.version && <div className={s.share}>
      {share.url ? <label>Enlace de solo lectura <input readOnly value={share.url} onFocus={event => event.currentTarget.select()} /></label> : <>
        <p>Cualquiera con el enlace podrá ver la versión {value.version}. Los cambios posteriores no aparecerán.</p>
        <button className="button primary" disabled={share.busy} onClick={() => void shareVersion(value.version)}>{share.busy ? 'Creando enlace…' : 'Crear enlace de solo lectura'}</button>
      </>}
      {share.error && <p role="alert">{share.error}</p>}
    </div>}
    <DeliverableContent key={value.version} value={value} />
  </article>
}
