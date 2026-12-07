import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, Download, MoreHorizontal, Share2, Users, X } from 'lucide-react'
import type { ArtifactRecord, ArtifactSelection } from '../../../../packages/contracts/src/artifacts'
import { post,request } from '../client'
import { artifactCopy as c } from '../copy/artifacts-es'
import { SelectionContext } from './selection'
import { ShareSheet } from './ShareSheet'
import { ArtifactBody } from './ArtifactBody'
import s from './ArtifactViewer.module.css'

export type ArtifactViewerProps = { artifact:ArtifactRecord; onClose:()=>void; children?:ReactNode; toolbar?:ReactNode; onRequest?:(text:string,selection?:ArtifactSelection)=>Promise<void> }
export function ArtifactViewer({artifact:initial,onClose,children,toolbar,onRequest}:ArtifactViewerProps) {
  const [artifact,setArtifact]=useState(initial), [selection,setSelection]=useState<ArtifactSelection>(), [share,setShare]=useState(false)
  const [text,setText]=useState(''), [busy,setBusy]=useState(false), [error,setError]=useState(''), [change,setChange]=useState<{summary:string;version:number}>()
  const [historical,setHistorical]=useState(false)
  const readOnly=historical||artifact.access==='view'||artifact.access==='comment'
  const dialog=useRef<HTMLDialogElement>(null), input=useRef<HTMLInputElement>(null), startY=useRef(0)
  useEffect(()=>{ const previous=document.activeElement as HTMLElement|null;dialog.current?.showModal(); const overflow=document.body.style.overflow;document.body.style.overflow='hidden'
    return()=>{ document.body.style.overflow=overflow; previous?.focus() } },[])
  useEffect(()=>{ if(!change)return;const timer=setTimeout(()=>setChange(undefined),6000);return()=>clearTimeout(timer) },[change])
  function selected(value?:ArtifactSelection){setSelection(value);if(value)input.current?.focus()}
  async function ask(value=text,contextSelection=selection) {
    if(!value.trim()||busy||readOnly)return
    setBusy(true);setError('')
    try {
      let oldVersion=artifact.version
      if(onRequest) await onRequest(value,contextSelection)
      else { const fresh=artifact.kind==='doc'?await request<ArtifactRecord>('artifacts/'+artifact.id):artifact
        oldVersion=fresh.version
        const result=await post<{artifact:ArtifactRecord;summary:string}>('artifacts/'+artifact.id+'/requests',{text:value,selection:contextSelection,clientId:crypto.randomUUID(),version:fresh.version})
        setArtifact(result.artifact);setChange({summary:result.summary,version:oldVersion}) }
      setText('');setSelection(undefined)
    } catch {setError(c.requestError)} finally{setBusy(false)}
  }
  async function undo(){if(!change)return;setBusy(true);try{setArtifact(await post<ArtifactRecord>('artifacts/'+artifact.id+'/restore',{version:change.version,expectedVersion:artifact.version}));setChange(undefined)}catch{setError(c.requestError)}finally{setBusy(false)}}
  return createPortal(<SelectionContext.Provider value={{selection,setSelection:selected}}><dialog ref={dialog} className={s.viewer} aria-label={artifact.title}
    onCancel={event=>{event.preventDefault();if(!share)onClose()}}>
    <header className={s.header} onPointerDown={event=>{startY.current=event.clientY}} onPointerUp={event=>{if(event.pointerType==='touch'&&event.clientY-startY.current>100)onClose()}}>
      <button className={s.icon} aria-label={c.close} onClick={onClose}><X size={20}/></button>
      <div className={s.heading}><h1>{artifact.title}</h1><p aria-live="polite">{c.kinds[artifact.kind]} · {busy?c.working:historical?c.readOnly:'v'+artifact.version}</p></div>
      <button className={s.icon} aria-label={artifact.kind==='doc'?c.people:c.share} onClick={()=>setShare(true)}>{artifact.kind==='doc'?<Users size={19}/>:<Share2 size={18}/>}</button>
      <button className={s.icon} aria-label={artifact.kind==='pdf'||artifact.kind==='report'?c.download:c.more} onClick={()=>setShare(true)}>{artifact.kind==='pdf'||artifact.kind==='report'?<Download size={19}/>:<MoreHorizontal size={20}/>}</button>
    </header>
    <div className={s.body} data-kind={artifact.kind} aria-busy={busy}>
      {children??<ArtifactBody artifact={artifact} historical={historical} readOnly={readOnly} onChange={setArtifact} onRequest={(value,context)=>ask(value,context)}/>}
      {change&&<div className={s.change} role="status"><span>✦ {c.done} {change.summary}</span><button disabled={busy} onClick={()=>void undo()}>{c.undo}</button></div>}
    </div>
    {readOnly?<div className={s.footer}>{historical?<button className={s.pill} onClick={()=>{void request<ArtifactRecord>('artifacts/'+initial.id).then(setArtifact);setHistorical(false)}}>{c.current}</button>:c.readOnly}</div>:<footer className={s.footer}>
      {toolbar}
      {selection&&<><div className={s.chip} role="status" aria-live="polite"><span>{c.selected}{selection.label}</span><button aria-label={c.clear} onClick={()=>setSelection(undefined)}><X size={14}/></button></div>
        <div className={s.quick}>{(selection.kind==='pdf'?c.pdfChoices:c.choices).map(label=><button key={label} disabled={busy} onClick={()=>void ask(label)}>{label}</button>)}</div></>}
      <form className={s.composer} onSubmit={event=>{event.preventDefault();void ask()}}><span aria-hidden="true">✦</span><input ref={input} aria-label={c.ask} placeholder={c.placeholder} value={text} onChange={event=>setText(event.target.value)}/><button aria-label={c.send} disabled={busy||!text.trim()}><ArrowUp size={18}/></button></form>
      {error&&<p className={s.error} role="alert">{error}</p>}
    </footer>}
    {share&&<ShareSheet artifact={artifact} onUpdate={setArtifact} onClose={()=>setShare(false)} onVersion={value=>{setArtifact(value);setHistorical(true);setShare(false)}} onRestore={value=>{setArtifact(value);setHistorical(false);setShare(false)}}/>}
  </dialog></SelectionContext.Provider>,document.body)
}
