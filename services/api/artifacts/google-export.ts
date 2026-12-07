import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ArtifactRecord,DocNode,ExportJob } from '../../../packages/contracts/src/artifacts.ts'
import type { ArtifactStore } from './store.ts'
import type { ConnectorService } from '../connectors/connector-service.ts'
import { documentMarkdown } from './document.ts'
import { requireUserId } from '../user-context.ts'
import { Problem } from '../mission.ts'
type GoogleJob={job:ExportJob;requestedBy:string;expiresAt:number;input:{title:string;content:string}}
export async function requestGoogleExport(store:ArtifactStore,connectors:ConnectorService,artifact:ArtifactRecord){
  if(artifact.kind!=='doc')throw new Problem(400,'Solo puedes exportar documentos a Google Docs.')
  if(!await connectors.isConnected(requireUserId(),'google_drive'))throw new Problem(409,'Conecta Google Drive en Ajustes para continuar.')
  const job:ExportJob={id:randomUUID(),artifactId:artifact.id,version:artifact.version,format:'gdocs',state:'approval',approval:{summary:'Crear «'+artifact.title+'» en tu Google Drive',preview:documentMarkdown(artifact.content.document as DocNode).slice(0,1500)}}
  const {owner}=await store.access(artifact.id)
  await store.db.change(async tx=>tx.set(store.path(artifact.id,owner)+'/exports/'+job.id,{job,requestedBy:requireUserId(),expiresAt:Date.now()+15*60_000,input:{title:artifact.title,content:documentMarkdown(artifact.content.document as DocNode)}} satisfies GoogleJob))
  return job
}
export async function approveGoogleExport(store:ArtifactStore,connectors:ConnectorService,id:string,jobId:string){
  const {owner}=await store.access(id),path=store.path(id,owner)+'/exports/'+jobId
  const record=await store.db.change(async tx=>{const record=await tx.get<GoogleJob>(path);if(!record||record.expiresAt<Date.now()||record.requestedBy!==requireUserId())throw new Problem(409,'La aprobación ya no está pendiente.');if(record.job.state==='ready')return record;if(record.job.state!=='approval')throw new Problem(409,'La aprobación ya no está pendiente.');tx.set(path,{...record,job:{...record.job,state:'running'}});return record})
  if(record.job.state==='ready')return record.job
  try{
    const result=await connectors.invokeTool(requireUserId(),'drive.create_doc',record.input,{approval:{id:jobId,userId:requireUserId(),tool:'drive.create_doc',approved:true}})
    const data=z.object({fileId:z.string().min(1),webViewLink:z.url().optional()}).parse(result.data),url=data.webViewLink??'https://docs.google.com/document/d/'+encodeURIComponent(data.fileId)+'/edit'
    if(!url.startsWith('https://docs.google.com/'))throw new Problem(502,'Google no devolvió un enlace válido.')
    const job:ExportJob={...record.job,state:'ready',href:url};delete job.approval
    await store.db.change(async tx=>tx.set(path,{...record,job}));return job
  }catch(error){await store.db.change(async tx=>tx.set(path,{...record,job:{...record.job,state:'failed'}}));throw error}
}
