import { useEffect, useRef, useState } from 'react'
import { Copy, Download, History, Link, Mail, RotateCcw, X } from 'lucide-react'
import type { ArtifactRecord, ArtifactVersion, ExportJob, ExportFormat } from '../../../../packages/contracts/src/artifacts'
import { EXPORTS } from '../../../../packages/contracts/src/artifacts'
import { post, request } from '../client'
import { artifactCopy as c } from '../copy/artifacts-es'
import s from './ArtifactViewer.module.css'

export function ShareSheet({artifact,onClose,onVersion,onRestore,onUpdate}:{artifact:ArtifactRecord;onClose:()=>void;onVersion:(value:ArtifactRecord)=>void;onRestore:(value:ArtifactRecord)=>void;onUpdate:(value:ArtifactRecord)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [versions,setVersions]=useState<ArtifactVersion[]>([]), [busy,setBusy]=useState(false), [error,setError]=useState(''), [email,setEmail]=useState(''), [url,setUrl]=useState('')
  const [approval,setApproval]=useState<{id:string;to:string;subject:string;body:string}>()
  const [google,setGoogle]=useState<ExportJob>()
  const path='artifacts/'+artifact.id
  const formats=EXPORTS[artifact.kind].filter(format=>format!=='link'&&(artifact.kind==='sheet'?format==='xlsx'||format==='csv':!['canvas','image','site'].includes(artifact.kind)))
  useEffect(()=>{dialog.current?.showModal();const abort=new AbortController();void request<ArtifactVersion[]>(path+'/versions',{signal:abort.signal}).then(setVersions).catch(()=>{});return()=>abort.abort()},[path])
  async function run(work:()=>Promise<void>){setBusy(true);setError('');try{await work()}catch(cause){setError(cause instanceof Error?cause.message:c.requestError)}finally{setBusy(false)}}
  async function exportFile(format:ExportFormat){await run(async()=>{
    let job=await post<ExportJob>(path+'/exports',{format,version:artifact.version})
    if(job.state==='approval'){setGoogle(job);return}
    if(job.state==='queued'||job.state==='running') { job=await request<ExportJob>(path+'/exports/'+job.id) }
    if(job.state!=='ready'||!job.href)throw new Error(c.requestError)
    const anchor=document.createElement('a');anchor.href=job.href;anchor.download='';anchor.click()
  })}
  return <dialog ref={dialog} className={s.sheet} aria-labelledby="artifact-share-title" onCancel={event=>{event.preventDefault();onClose()}} onClick={event=>{if(event.target===event.currentTarget){const rect=event.currentTarget.getBoundingClientRect();if(event.clientY<rect.top)onClose()}}}>
    <div className={s.sheetHead}><h2 id="artifact-share-title">{c.share}</h2><button className={s.icon} aria-label={c.cancel} onClick={onClose}><X size={18}/></button></div>
    {(!artifact.access||artifact.access==='owner')&&<form className={s.invite} onSubmit={event=>{event.preventDefault();void run(async()=>{setApproval(await post(path+'/invitations',{email,perm:'edit',version:artifact.version}))})}}>
      <input type="email" required aria-label={c.email} placeholder={c.email} value={email} onChange={event=>setEmail(event.target.value)}/><button disabled={busy}>{c.invite}</button>
    </form>}
    {artifact.collaborators.map(person=><div className={s.row} key={person.email}><UsersIcon name={person.name}/><span><strong>{person.name}</strong><small>{person.email}</small></span>{(!artifact.access||artifact.access==='owner')?<select aria-label={'Permiso de '+person.name} disabled={busy} value={person.perm} onChange={event=>void run(async()=>onUpdate(await request<ArtifactRecord>(path+'/collaborators',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:person.email,perm:event.target.value,version:artifact.version})})))}><option value="edit">Puede editar</option><option value="comment">Puede comentar</option><option value="view">Puede ver</option></select>:<small>{person.perm==='edit'?'Puede editar':person.perm==='comment'?'Puede comentar':'Puede ver'}</small>}</div>)}
    {approval&&<section aria-label="Necesita tu OK"><h3>Antes de enviar</h3><p className={s.muted}>{approval.to}</p><strong>{approval.subject}</strong><p>{approval.body}</p><div className={s.export}>
      <button className={s.pill} onClick={()=>setApproval(undefined)}>{c.cancel}</button><button className={s.pill} disabled={busy} onClick={()=>void run(async()=>{const result=await post<{artifact:ArtifactRecord}>(path+'/invitations/'+approval.id+'/approve',{});onUpdate(result.artifact);setApproval(undefined);setEmail('')})}>{c.accept}</button></div></section>}
    {(!artifact.access||artifact.access==='owner')&&<button className={s.row} disabled={busy} onClick={()=>void run(async()=>{const result=await request<{url:string;artifact:ArtifactRecord}>(path+'/share',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({link:{enabled:true,perm:'view'},version:artifact.version})});setUrl(result.url);onUpdate(result.artifact)})}>
      <Link/><span><strong>{c.link}</strong><small>Cualquiera con el enlace puede ver · 30 días</small></span>
    </button>}
    {url&&<button className={s.row} onClick={()=>void run(async()=>{await navigator.clipboard.writeText(url)})}><Copy/><span><strong>{c.copyLink}</strong><small>{url}</small></span></button>}
    {artifact.link.enabled&&(!artifact.access||artifact.access==='owner')&&<button className={s.pill} disabled={busy} onClick={()=>void run(async()=>{const result=await request<{artifact:ArtifactRecord}>(path+'/share',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({link:{enabled:false,perm:'view'},version:artifact.version})});onUpdate(result.artifact);setUrl('')})}>Desactivar enlace</button>}
    {!!formats.length&&<><h3>{c.export}</h3><div className={s.export}>{formats.map(format=><button className={s.pill} disabled={busy} key={format} onClick={()=>void exportFile(format)}><Download size={12}/> {format==='gdocs'?'Google Docs':format.toUpperCase()}</button>)}</div></>}
    {google?.state==='approval'&&<section aria-label="Antes de crear en Google"><h3>Antes de crear en Google</h3><strong>{google.approval?.summary}</strong><p className={s.muted}>{google.approval?.preview}</p><div className={s.export}><button className={s.pill} onClick={()=>setGoogle(undefined)}>{c.cancel}</button><button className={s.pill} disabled={busy} onClick={()=>void run(async()=>setGoogle(await post<ExportJob>(path+'/exports/'+google.id+'/approve',{})))}>Crear en Google Docs</button></div></section>}
    {google?.state==='ready'&&google.href&&<a className={s.row} href={google.href} target="_blank" rel="noopener noreferrer">Abrir en Google Docs</a>}
    {artifact.kind==='pdf'&&<button className={s.row} disabled={busy} onClick={()=>void run(async()=>{const doc=await post<ArtifactRecord>(path+'/document',{});window.dispatchEvent(new CustomEvent('nexo:open-artifact',{detail:doc}));onClose()})}><Mail/><span><strong>{c.convert}</strong><small>Una copia editable, sin cambiar el original</small></span></button>}
    <h3>{c.versions}</h3>{versions.map(version=><div className={s.row} key={version.version}><History/><span><button className={s.row} disabled={busy} onClick={()=>void run(async()=>onVersion(await request<ArtifactRecord>(path+'?version='+version.version)))}><span><strong>v{version.version} · {version.summary}</strong><small>{new Intl.DateTimeFormat('es',{dateStyle:'short',timeStyle:'short'}).format(version.updatedAt)}</small></span></button></span>
      {version.version!==(versions[0]?.version??artifact.version)&&(!artifact.access||artifact.access==='owner'||artifact.access==='edit')&&<button className={s.icon} disabled={busy} aria-label={c.restore+' '+version.version} onClick={()=>void run(async()=>onRestore(await post<ArtifactRecord>(path+'/restore',{version:version.version,expectedVersion:versions[0]?.version??artifact.version})))}><RotateCcw size={16}/></button>}
    </div>)}
    {busy&&<p className={s.muted} role="status">Preparando…</p>}{error&&<p className={s.error} role="alert">{error}</p>}
  </dialog>
}
function UsersIcon({name}:{name:string}){return <span aria-hidden="true">{name.slice(0,2).toUpperCase()}</span>}
