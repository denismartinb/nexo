import { useEffect,useState } from 'react'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import { post,request } from '../client'
import s from './DocumentEditor.module.css'
type Comment={id:string;author:string;text:string;at:number}
export function DocumentComments({artifact,historical}:{artifact:ArtifactRecord;historical:boolean}){
 const [open,setOpen]=useState(false),[comments,setComments]=useState<Comment[]>([]),[text,setText]=useState(''),[error,setError]=useState(false),[busy,setBusy]=useState(false)
 const path='artifacts/'+artifact.id+'/comments'
 useEffect(()=>{if(!open)return;const controller=new AbortController();void request<Comment[]>(path,{signal:controller.signal}).then(setComments).catch(()=>{});return()=>controller.abort()},[path,open,artifact.version])
 async function submit(event:React.FormEvent){
  event.preventDefault();if(!text.trim()||busy)return;setBusy(true);setError(false)
  try{const comment=await post<Comment>(path,{text});setComments(values=>[...values,comment]);setText('')}catch{setError(true)}finally{setBusy(false)}
 }
 return <section className={s.comments}>
  <button className={s.commentToggle} onClick={()=>setOpen(value=>!value)} aria-expanded={open}>Comentarios{comments.length?' · '+comments.length:''}</button>
  {open&&<><ol>{comments.map(comment=><li key={comment.id}><strong>{comment.author}</strong><p>{comment.text}</p></li>)}</ol>
   {!historical&&artifact.access!=='view'&&<form onSubmit={submit}><input aria-label="Comentario" placeholder="Deja un comentario…" value={text} maxLength={4000} onChange={event=>setText(event.target.value)}/><button disabled={busy||!text.trim()}>Comentar</button></form>}
   {error&&<p role="alert">No se pudo guardar. Tu comentario sigue aquí.</p>}
  </>}
 </section>
}
