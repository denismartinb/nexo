import type { Express } from 'express'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import type { ArtifactRecord, DocNode, EditProposal, PdfSpec } from '../../../packages/contracts/src/artifacts.ts'
import { pdfSpec } from '../../../packages/pdf/schema.ts'
import { pdfToDocument } from '../../../packages/pdf/render.ts'
import { Problem } from '../mission.ts'
import { RunnerStore } from '../runner-store.ts'
import type { ApiContext } from '../services.ts'
import { currentUser,requireUserId } from '../user-context.ts'
import { generatedPreviewHeaders } from '../web-policy.ts'
import { ArtifactStore } from './store.ts'
import { ArtifactExports } from './exports.ts'
import { documentDigest, resolveProposal, validateDocument } from './document.ts'
import { editRequest,selectionSchema } from './requests.ts'
import { signCollab } from './collab-token.ts'
import { registerSharing } from './sharing.ts'
import { requestGoogleExport,approveGoogleExport } from './google-export.ts'
import { registerArtifactComments } from './comments.ts'
import { registerEditorRoutes } from './editor-routes.ts'
import { sheetContent,canvasContent } from './editing-schema.ts'

const id=z.string().regex(/^[\w-]{1,128}$/),version=z.number().int().positive()
export function registerArtifacts(app:Express,context:ApiContext){
  const artifacts=context.artifacts,exports=new ArtifactExports(artifacts,context.config)
  const key=(value:unknown)=>id.parse(value)
  registerSharing(app,artifacts,context,exports)
  registerArtifactComments(app,artifacts)
  registerEditorRoutes(app,artifacts)
  app.get('/v1/artifacts',async(req,res)=>res.json(await artifacts.listArtifacts(id.optional().parse(req.query.missionId))))
  app.post('/v1/artifacts',async(req,res)=>{
    const input=z.object({kind:z.enum(['pdf','report','doc','sheet','canvas','site','image']),title:z.string().trim().min(1).max(300),palette:z.enum(['brisa','grafito','musgo']).optional(),missionId:id.optional(),content:z.record(z.string(),z.unknown())}).parse(req.body)
    if(input.missionId){const uid=requireUserId();if(!await context.runner?.read(uid,input.missionId)&&!await context.store.read(input.missionId))throw new Problem(404,'Misión inexistente.')}
    if(input.kind==='pdf'||input.kind==='report')pdfSpec.parse(input.content.spec)
    if(input.kind==='doc')validateDocument(input.content.document as DocNode)
    if(input.kind==='sheet')sheetContent.parse(input.content)
    if(input.kind==='canvas')canvasContent.parse(input.content)
    if(Buffer.byteLength(JSON.stringify(input))>700_000)throw new Problem(413,'El archivo es demasiado grande.')
    res.status(201).json(await artifacts.createArtifact(input))
  })
  app.get('/v1/artifacts/:id',async(req,res)=>res.json(await artifacts.readArtifact(key(req.params.id),z.coerce.number().int().positive().optional().parse(req.query.version))))
  app.get('/v1/artifacts/:id/versions',async(req,res)=>res.json(await artifacts.listVersions(key(req.params.id))))
  app.post('/v1/artifacts/:id/restore',async(req,res)=>{const body=z.object({version,expectedVersion:version}).parse(req.body);const artifact=await artifacts.restoreArtifact(key(req.params.id),body.version,body.expectedVersion);if(artifact.kind==='doc')context.collaboration?.replace(artifact.id,artifact.content.document as DocNode);res.json(artifact)})
  app.post('/v1/artifacts/:id/requests',async(req,res)=>{
    const {text,selection,clientId,version:expected}=z.object({text:z.string().trim().min(1).max(4000),selection:selectionSchema.optional(),clientId:z.uuid(),version}).parse(req.body)
    const artifact=await artifacts.readArtifact(key(req.params.id)),path=artifacts.path(artifact.id)+'/requests/'+clientId
    const previous=await artifacts.db.get<{artifact?:ArtifactRecord;summary?:string}>(path)
    if(previous?.artifact){res.json(previous);return}
    if(artifact.version!==expected)throw new Problem(409,'El archivo ha cambiado. Señálalo de nuevo.')
    await artifacts.db.change(async tx=>{if(await tx.get(path))throw new Problem(409,'Este cambio ya se está preparando.');tx.set(path,{text,selection:selection??null,state:'running',createdAt:Date.now()})})
    try{const result=await editRequest(artifacts,context,artifact,text,selection);await artifacts.db.change(async tx=>tx.set(path,result));res.json(result)}
    catch(error){await artifacts.db.change(async tx=>tx.delete(path));throw error}
  })
  app.get('/v1/artifacts/:id/preview',async(req,res)=>{
    const artifact=await artifacts.readArtifact(key(req.params.id),z.coerce.number().int().positive().optional().parse(req.query.version))
    const spec=pdfSpec.parse(artifact.content.spec)
    res.set(generatedPreviewHeaders).send(await exports.renderer.call('preview',spec,artifact.title))
  })
  app.post('/v1/artifacts/:id/exports',async(req,res)=>{const body=z.object({format:z.enum(['pdf','docx','md','xlsx','csv','png','jpg','gdocs','gsheets','link']),version}).parse(req.body);const artifact=await artifacts.readArtifact(key(req.params.id),body.version);res.status(201).json(body.format==='gdocs'?await requestGoogleExport(artifacts,context.connectors,artifact):await exports.create(artifact,body.format))})
  app.post('/v1/artifacts/:id/exports/:job/approve',async(req,res)=>res.json(await approveGoogleExport(artifacts,context.connectors,key(req.params.id),key(req.params.job))))
  app.get('/v1/artifacts/:id/exports/:job',async(req,res)=>res.json((await exports.read(key(req.params.id),key(req.params.job))).job))
  app.get('/v1/artifacts/:id/exports/:job/download',async(req,res)=>{
    const result=await exports.download(key(req.params.id),key(req.params.job),z.string().max(100).parse(req.query.token))
    res.set('X-Content-Type-Options','nosniff').attachment('nexo.'+result.format).type(result.mime).send(result.data)
  })
  app.post('/v1/artifacts/:id/document',async(req,res)=>{
    const artifact=await artifacts.readArtifact(key(req.params.id))
    if(artifact.kind!=='pdf')throw new Problem(400,'Solo puedes convertir un PDF.')
    res.status(201).json(await artifacts.createArtifact({kind:'doc',title:artifact.title,palette:artifact.palette,...(artifact.missionId?{missionId:artifact.missionId}:{}),content:{document:pdfToDocument(pdfSpec.parse(artifact.content.spec))}}))
  })
  app.put('/v1/artifacts/:id/document',async(req,res)=>{
    const body=z.object({version,document:z.record(z.string(),z.unknown())}).parse(req.body),document=body.document as DocNode
    validateDocument(document)
    res.json(await artifacts.changeArtifact(key(req.params.id),body.version,'Documento guardado',current=>{
      if(current.kind!=='doc')throw new Problem(400,'No es un documento.')
      const proposal=current.content.proposal as EditProposal|undefined
      return {...current,content:{...current.content,document,...(proposal?.state==='proposed'&&documentDigest(document)!==current.content.proposalDigest?{proposal:{...proposal,state:'stale'}}:{})}}
    }))
  })
  app.post('/v1/artifacts/:id/proposals/:proposal',async(req,res)=>{
    const body=z.object({decision:z.enum(['accepted','rejected']),version}).parse(req.body)
    const result=await artifacts.changeArtifact(key(req.params.id),body.version,body.decision==='accepted'?'Propuesta aceptada':'Propuesta descartada',current=>{
      const proposal=current.content.proposal as EditProposal|undefined
      if(!proposal||proposal.id!==key(req.params.proposal))throw new Problem(404,'Propuesta inexistente.')
      const result=resolveProposal(current.content.document as DocNode,proposal,body.decision,String(current.content.proposalDigest))
      return {...current,content:{...current.content,...result}}
    })
    if(body.decision==='accepted')context.collaboration?.replace(result.id,result.content.document as DocNode)
    res.json(result)
  })
  app.get('/v1/artifacts/:id/collaboration',async(req,res)=>{
    const {record,owner}=await artifacts.access(key(req.params.id)),{NEXO_COLLAB_URL:url,NEXO_COLLAB_SECRET:secret}=context.config.env
    if(record.kind!=='doc'||!url||!secret)throw new Problem(503,'La colaboración en directo aún no está disponible.')
    const user=currentUser()!,permission=owner===user.uid?'edit':record.collaborators.find(c=>c.email.toLowerCase()===user.email.toLowerCase())!.perm
    const token=signCollab({artifactId:record.id,owner,uid:user.uid,email:user.email,name:user.name??user.email,perm:permission,exp:Date.now()+60*60_000},secret)
    res.json({url,token,uid:user.uid,name:user.name??'Tú',color:'#7864d8',perm:permission})
  })
  return artifacts
}
