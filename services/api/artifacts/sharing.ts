import { randomBytes,randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import type { ArtifactRecord,DocNode } from '../../../packages/contracts/src/artifacts.ts'
import type { ApiContext } from '../services.ts'
import { Problem } from '../mission.ts'
import { currentUser,requireUserId } from '../user-context.ts'
import { generatedPreviewHeaders } from '../web-policy.ts'
import { documentMarkdown } from './document.ts'
import { pdfSpec } from '../../../packages/pdf/schema.ts'
import { ArtifactStore } from './store.ts'
import { ArtifactExports } from './exports.ts'
import { RunnerStore } from '../runner-store.ts'
const id=z.string().regex(/^[\w-]{1,128}$/),perm=z.enum(['view','comment','edit'])
type Share={owner:string;artifactId:string;expiresAt:number;version:number;generation:string}
type Invite={id:string;email:string;perm:'view'|'comment'|'edit';subject:string;body:string;expiresAt:number;state:'pending'|'sending'|'sent';version:number}
const sharePath=(store:ArtifactStore,token:string)=>store.db.user('_artifact_shares')+'/links/'+token
async function own(store:ArtifactStore,id:string){const artifact=await store.db.get<ArtifactRecord>(store.path(id));if(!artifact)throw new Problem(404,'No encontramos este archivo.');return artifact}
export function registerSharing(app:Express,store:ArtifactStore,context:ApiContext,exports:ArtifactExports){
  const origin=context.config.env.NEXO_APP_ORIGIN??context.config.env.NEXO_PUBLIC_ORIGIN??'http://localhost:8080'
  async function link(artifact:ArtifactRecord){
    const token=randomBytes(32).toString('base64url'),generation=randomUUID(),expiresAt=Date.now()+30*24*60*60_000
    await store.db.change(async tx=>{tx.set(sharePath(store,token),{owner:requireUserId(),artifactId:artifact.id,version:artifact.version,expiresAt,generation} satisfies Share)})
    return {url:origin+'/s/'+token,expiresAt,generation}
  }
  app.put('/v1/artifacts/:id/share',async(req,res)=>{
    const body=z.object({version:z.number().int().positive(),link:z.object({enabled:z.boolean(),perm:z.literal('view')})}).parse(req.body),artifact=await own(store,id.parse(req.params.id))
    if(artifact.version!==body.version)throw new Problem(409,'El archivo ha cambiado.')
    const shared=body.link.enabled?await link(artifact):undefined
    const updated=await store.changeArtifact(artifact.id,artifact.version,body.link.enabled?'Enlace compartido':'Enlace desactivado',current=>({...current,link:{enabled:body.link.enabled,perm:'view',...(shared?{expiresAt:shared.expiresAt,generation:shared.generation}:{})}}))
    res.json({...shared,artifact:updated})
  })
  app.put('/v1/artifacts/:id/collaborators',async(req,res)=>{
    const body=z.object({email:z.email(),perm,version:z.number().int().positive()}).parse(req.body),artifact=await own(store,id.parse(req.params.id))
    res.json(await store.changeArtifact(artifact.id,body.version,'Permisos actualizados',current=>({...current,collaborators:current.collaborators.map(c=>c.email.toLowerCase()===body.email.toLowerCase()?{...c,perm:body.perm}:c)})))
  })
  app.post('/v1/artifacts/:id/invitations',async(req,res)=>{
    const body=z.object({email:z.email().max(320),perm,version:z.number().int().positive()}).parse(req.body),artifact=await own(store,id.parse(req.params.id))
    if(body.version!==artifact.version)throw new Problem(409,'El archivo ha cambiado.')
    if(!await context.connectors.isConnected(requireUserId(),'gmail'))throw new Problem(409,'Conecta Gmail en Ajustes para enviar invitaciones.')
    const invitation:Invite={id:randomUUID(),email:body.email.toLowerCase(),perm:body.perm,version:artifact.version,state:'pending',expiresAt:Date.now()+10*60_000,subject:'Invitación a «'+artifact.title+'»',body:(currentUser()?.name??'Alguien')+' te invita a '+(body.perm==='edit'?'editar':body.perm==='comment'?'comentar':'ver')+' «'+artifact.title+'» en Nexo.\n\n'+origin+'/artifact/'+artifact.id}
    await store.db.change(async tx=>tx.set(store.path(artifact.id)+'/invitations/'+invitation.id,invitation))
    res.status(201).json({id:invitation.id,to:invitation.email,subject:invitation.subject,body:invitation.body})
  })
  app.post('/v1/artifacts/:id/invitations/:approval/approve',async(req,res)=>{
    const artifact=await own(store,id.parse(req.params.id)),path=store.path(artifact.id)+'/invitations/'+id.parse(req.params.approval)
    const invitation=await store.db.change(async tx=>{const value=await tx.get<Invite>(path);if(!value||value.state!=='pending'||value.expiresAt<Date.now())throw new Problem(409,'La invitación ya no está pendiente.');tx.set(path,{...value,state:'sending'});return value})
    const updated=await store.changeArtifact(artifact.id,artifact.version,'Colaborador invitado',current=>({...current,collaborators:[...current.collaborators.filter(person=>person.email!==invitation.email),{email:invitation.email,name:invitation.email.split('@')[0],color:'#7864d8',perm:invitation.perm}]}))
    // Exact recipient and contents were previewed above; neither can be replaced at approval time.
    await context.connectors.invokeTool(requireUserId(),'gmail.send',{to:invitation.email,subject:invitation.subject,body:invitation.body},{approval:{id:invitation.id,userId:requireUserId(),tool:'gmail.send',approved:true}})
    await store.db.change(async tx=>tx.set(path,{...invitation,state:'sent'}))
    res.json({artifact:updated})
  })
}
export function registerArtifactLinks(app:Express,context:ApiContext){
  const store=context.artifacts,exports=new ArtifactExports(store,context.config)
  app.get('/s/:token',async(req,res)=>{
    const token=z.string().regex(/^[\w-]{43}$/).parse(req.params.token),share=await store.db.get<Share>(sharePath(store,token))
    if(!share||share.expiresAt<Date.now())throw new Problem(404,'Este enlace ha caducado.')
    const current=await store.db.get<ArtifactRecord>(store.path(share.artifactId,share.owner)),artifact=await store.db.get<ArtifactRecord>(store.path(share.artifactId,share.owner)+'/versions/'+share.version)
    if(!artifact||!current?.link.enabled||current.link.generation!==share.generation)throw new Problem(404,'Este enlace ya no está disponible.')
    res.set(generatedPreviewHeaders)
    if(artifact.kind==='pdf'||artifact.kind==='report'){res.send(await exports.renderer.call('preview',pdfSpec.parse(artifact.content.spec),artifact.title));return}
    const escape=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
    const text=artifact.kind==='doc'?documentMarkdown(artifact.content.document as DocNode):JSON.stringify(artifact.content,null,2)
    res.send('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+escape(artifact.title)+'</title><style>body{margin:0;background:#f3f1ec;color:#262525;font:16px/1.7 system-ui}main{max-width:720px;margin:40px auto;padding:40px;background:white;border-radius:18px}small{color:#777}pre{white-space:pre-wrap;font:inherit}</style><main><small>Nexo · Solo lectura</small><h1>'+escape(artifact.title)+'</h1><pre>'+escape(text)+'</pre></main></html>')
  })
}
