import { useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import { useArtifactSelection } from './selection'
import s from './ArtifactViewer.module.css'

export function PdfViewer({artifact,readOnly=false}:{artifact:ArtifactRecord;readOnly?:boolean}) {
  const [html,setHtml]=useState(''),[error,setError]=useState(false),[page,setPage]=useState(1),[total,setTotal]=useState(1),[zoom,setZoom]=useState(1)
  const frame=useRef<HTMLIFrameElement>(null),{setSelection}=useArtifactSelection()
  useEffect(()=>{const controller=new AbortController();setError(false);setHtml('');void fetch('/v1/artifacts/'+artifact.id+'/preview?version='+artifact.version,{signal:controller.signal,cache:'no-store'})
    .then(result=>{if(!result.ok)throw Error();return result.text()}).then(setHtml).catch(()=>{if(!controller.signal.aborted)setError(true)});return()=>controller.abort()},[artifact.id,artifact.version])
  useEffect(()=>{function message(event:MessageEvent){
    if(event.source!==frame.current?.contentWindow||!event.data||typeof event.data!=='object')return
    if(event.data.type==='nexo.pdf.page'&&Number.isInteger(event.data.page)&&Number.isInteger(event.data.total)){setPage(event.data.page);setTotal(event.data.total)}
    if(event.data.type==='nexo.pdf.select'&&!readOnly&&typeof event.data.blockId==='string')setSelection({kind:'pdf',page:Number(event.data.page)||1,blockId:event.data.blockId,label:'Página '+event.data.page+' · '+String(event.data.label).slice(0,65)})
  }window.addEventListener('message',message);return()=>window.removeEventListener('message',message)},[setSelection,readOnly])
  if(error)return <p role="alert" className={s.status}>No se pudo preparar la vista previa del PDF.</p>
  if(!html)return <p role="status" className={s.status}>Maquetando las páginas…</p>
  return <div className={s.pdf} onDoubleClick={()=>setZoom(value=>value===1?2:1)}><div className={s.counter} aria-live="polite">{page} / {total}</div><div className={s.zoom}>
    <button aria-label="Reducir zoom" onClick={()=>setZoom(value=>Math.max(.5,value-.25))}><Minus size={15}/></button><button aria-label="Ampliar zoom" onClick={()=>setZoom(value=>Math.min(3,value+.25))}><Plus size={15}/></button></div>
    <iframe ref={frame} title={artifact.title} className={s.frame} srcDoc={html} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{width:100/zoom+'%',height:100/zoom+'%',transform:'scale('+zoom+')',transformOrigin:'top left'}}/>
  </div>
}
