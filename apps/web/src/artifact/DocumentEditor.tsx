import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { AtSign, Bold, CheckSquare, ImagePlus, List, Type } from 'lucide-react'
import type { ArtifactRecord, DocNode, EditProposal } from '../../../../packages/contracts/src/artifacts'
import { post,request,sessionUserKey } from '../client'
import { artifactCopy as c } from '../copy/artifacts-es'
import { useArtifactSelection } from './selection'
import { NexoSuggestion,setNexoProposal } from './NexoSuggestion'
import s from './DocumentEditor.module.css'
import { documentMention,DocumentTask } from './document-extensions'
import { DocumentComments } from './DocumentComments'

type Ticket={url:string;token:string;name:string;uid:string;color:string;perm:'edit'|'view'|'comment'}
export function DocumentEditor(props:{artifact:ArtifactRecord;readOnly:boolean;historical:boolean;onChange:(value:ArtifactRecord)=>void}) {
  const [ticket,setTicket]=useState<Ticket|null>()
  useEffect(()=>{const controller=new AbortController();if(props.historical){setTicket(null);return}
    void request<Ticket>('artifacts/'+props.artifact.id+'/collaboration',{signal:controller.signal}).then(setTicket).catch(()=>{if(!controller.signal.aborted)setTicket(null)});return()=>controller.abort()},[props.artifact.id,props.historical])
  if(ticket===undefined)return <p className={s.document} role="status">Abriendo el documento…</p>
  return <Editor key={props.artifact.id+String(Boolean(ticket))+String(props.readOnly)+String(props.historical)} {...props} readOnly={props.readOnly||Boolean(ticket&&ticket.perm!=='edit')} ticket={ticket}/>
}
function Editor({artifact,readOnly,historical,onChange,ticket}:{artifact:ArtifactRecord;readOnly:boolean;historical:boolean;onChange:(value:ArtifactRecord)=>void;ticket:Ticket|null}) {
  const {setSelection}=useArtifactSelection(), version=useRef(artifact.version), timer=useRef<ReturnType<typeof setTimeout>>(undefined)
  const [status,setStatus]=useState<string>(c.saved),[error,setError]=useState(''),[people,setPeople]=useState<string[]>([])
  const [proposal,setProposal]=useState<EditProposal|undefined>(artifact.content.proposal as EditProposal|undefined),[busy,setBusy]=useState(false)
  const localKey='nexo:document:'+sessionUserKey()+':'+artifact.id
  const imageInput=useRef<HTMLInputElement>(null)
  const collab=useMemo(()=>{
    if(!ticket)return null
    const doc=new Y.Doc(),persistence=new IndexeddbPersistence(localKey,doc),provider=new HocuspocusProvider({url:ticket.url,name:artifact.id,document:doc,token:async()=>(await request<Ticket>('artifacts/'+artifact.id+'/collaboration')).token,
      onStatus:({status})=>setStatus(status==='connected'?c.saved:c.offline),onAwarenessUpdate:({states})=>setPeople(states.map(state=>String(state.user?.name??'')).filter(Boolean))})
    return {doc,provider,persistence}
  },[artifact.id,ticket])
  useEffect(()=>()=>{collab?.provider.destroy();void collab?.persistence.destroy();collab?.doc.destroy();clearTimeout(timer.current)},[collab])
  useEffect(()=>{if(!collab)return;const refresh=setInterval(()=>void request<ArtifactRecord>('artifacts/'+artifact.id).then(value=>{if(value.version>version.current)onChange(value)}).catch(()=>{}),1500);return()=>clearInterval(refresh)},[collab,artifact.id,onChange])
  const initial=useMemo(()=>{if(collab)return undefined;try{const local=JSON.parse(localStorage.getItem(localKey)??'null');if(local?.version===artifact.version&&local.document)return local.document}catch{}return artifact.content.document as DocNode},[])
  const editor=useEditor({extensions:[StarterKit.configure({undoRedo:collab?false:undefined}),TaskList,DocumentTask,documentMention(artifact.collaborators),Image.configure({allowBase64:true}),Placeholder.configure({placeholder:'Empieza a escribir…'}),NexoSuggestion,
    ...(collab?[Collaboration.configure({document:collab.doc}),CollaborationCaret.configure({provider:collab.provider,user:{name:ticket!.name,color:ticket!.color}})]:[])],
    content:initial,editable:!readOnly,editorProps:{attributes:{class:s.editor,'aria-label':artifact.title,role:'textbox','aria-multiline':'true'}},
    onSelectionUpdate:({editor})=>{const {from,to}=editor.state.selection;if(from!==to)setSelection({kind:'doc',from,to,text:editor.state.doc.textBetween(from,to,'\n'),label:editor.state.doc.textBetween(from,to,' ').slice(0,65)})},
    onUpdate:({editor})=>{if(readOnly)return;setStatus(navigator.onLine?c.saving:c.offline);setProposal(undefined)
      const document=editor.getJSON();if(!collab)try{localStorage.setItem(localKey,JSON.stringify({version:version.current,document}))}catch{}
      clearTimeout(timer.current);timer.current=setTimeout(()=>{void save(document)},800)
    }
  })
  const saving=useRef(false),pending=useRef<DocNode|undefined>(undefined)
  async function save(document:DocNode){
    if(collab){return}
    if(saving.current){pending.current=document;return}
    saving.current=true
    try{const result=await request<ArtifactRecord>('artifacts/'+artifact.id+'/document',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({document,version:version.current})});version.current=result.version;onChange(result);setStatus(c.saved);setError('');localStorage.removeItem(localKey)}
    catch{setStatus(c.offline);setError(c.requestError)}finally{saving.current=false;if(pending.current){const next=pending.current;pending.current=undefined;void save(next)}}
  }
  useEffect(()=>{if(!editor)return;if(!collab&&artifact.version!==version.current&&!saving.current)editor.commands.setContent(artifact.content.document as DocNode,{emitUpdate:false});const value=artifact.content.proposal as EditProposal|undefined;setProposal(value?.state==='proposed'?value:undefined);setNexoProposal(editor,value?.state==='proposed'?value:undefined);version.current=artifact.version},[artifact.version,editor,collab])
  useEffect(()=>{function online(){if(editor&&!collab)void save(editor.getJSON())}window.addEventListener('online',online);return()=>window.removeEventListener('online',online)},[editor,collab])
  async function resolve(decision:'accepted'|'rejected'){
    if(!proposal||!editor)return;setBusy(true)
    try {const value=await post<ArtifactRecord>('artifacts/'+artifact.id+'/proposals/'+proposal.id,{decision,version:version.current});version.current=value.version
      if(decision==='accepted'&&!collab)editor.commands.setContent(value.content.document as DocNode,{emitUpdate:false});setProposal(undefined);setNexoProposal(editor);onChange(value)
    }catch{setError(c.requestError)}finally{setBusy(false)}
  }
  async function image(file:File){try{if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>15_000_000)throw Error();const bitmap=await createImageBitmap(file),scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();const src=canvas.toDataURL('image/jpeg',.72);if(src.length>300_000)throw Error();editor?.chain().focus().setImage({src,alt:file.name}).run()}catch{setError('Elige una imagen JPG, PNG o WebP más pequeña.')}}
  const names=[...new Set(['Tú',...people])]
  return <article className={s.document}><h2 className={s.title}>{artifact.title}</h2><div className={s.presence}><div className={s.avatars}>{names.map(name=><span className={s.avatar} key={name}>{name.slice(0,1)}</span>)}<span className={s.avatar}>✦</span></div><span aria-live="polite">{names.join(', ')} y Nexo · {readOnly?c.readOnly:status}</span></div>
    <EditorContent editor={editor}/>
    <DocumentComments artifact={artifact} historical={historical}/>
    {!readOnly&&proposal?.state==='proposed'&&<aside className={s.proposal} aria-label="Propuesta de Nexo"><p>✦ {proposal.summary}</p><div className={s.actions}><button disabled={busy} onClick={()=>void resolve('rejected')}>{c.discard}</button><button disabled={busy} onClick={()=>void resolve('accepted')}>{c.accept}</button></div></aside>}
    {!readOnly&&<div className={s.toolbar} role="toolbar" aria-label="Formato del documento"><button aria-label={c.styles} onClick={()=>editor?.chain().focus().toggleHeading({level:2}).run()}><Type size={18}/></button>
      <button aria-label={c.bold} aria-pressed={editor?.isActive('bold')} onClick={()=>editor?.chain().focus().toggleBold().run()}><Bold size={17}/></button>
      <button aria-label={c.list} onClick={()=>editor?.chain().focus().toggleBulletList().run()}><List size={18}/></button><button aria-label={c.task} onClick={()=>editor?.chain().focus().toggleTaskList().run()}><CheckSquare size={17}/></button>
      <button aria-label={c.mention} onClick={()=>editor?.chain().focus().insertContent('@').run()}><AtSign size={17}/></button><button aria-label={c.image} onClick={()=>imageInput.current?.click()}><ImagePlus size={17}/></button><input hidden ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>{const file=event.target.files?.[0];if(file)void image(file);event.target.value=''}}/><button className={s.nexo} onClick={()=>{if(editor){const {from,to}=editor.state.selection;setSelection({kind:'doc',from,to,text:editor.state.doc.textBetween(from,to),label:from===to?c.continue:editor.state.doc.textBetween(from,to).slice(0,65)})}}}>✦ Nexo</button></div>}
    {error&&<p className={s.error} role="alert">{error}</p>}
  </article>
}
