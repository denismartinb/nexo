import { randomUUID, randomBytes, createHash } from 'node:crypto'
import type { ArtifactRecord, DocNode, ExportFormat, ExportJob, PdfSpec } from '../../../packages/contracts/src/artifacts.ts'
import { EXPORTS } from '../../../packages/contracts/src/artifacts.ts'
import { GcsOutputStore, MemoryOutputStore, type BinaryOutputReference } from '../outputs.ts'
import type { Config } from '../config.ts'
import { Problem } from '../mission.ts'
import { requireUserId } from '../user-context.ts'
import { pdfToDocument } from '../../../packages/pdf/render.ts'
import { documentMarkdown, documentPdf, documentWord } from './document.ts'
import { PdfRenderer } from './pdf-client.ts'
import type { ArtifactStore } from './store.ts'
import { exportSheet } from './sheet-export.ts'

type StoredExport={job:ExportJob;expiresAt:number;tokenHash:string;output:BinaryOutputReference}
export class ArtifactExports {
  readonly renderer:PdfRenderer
  private outputs:MemoryOutputStore|GcsOutputStore
  private readonly artifacts:ArtifactStore
  constructor(artifacts:ArtifactStore,config:Config){this.artifacts=artifacts;this.renderer=new PdfRenderer(config.env.NEXO_PDF_RENDERER_URL);this.outputs=config.memoryMode?new MemoryOutputStore():new GcsOutputStore(config.env.NEXO_OUTPUT_BUCKET??'nexo-agente-artifacts-'+config.project)}
  async create(artifact:ArtifactRecord,format:ExportFormat){
    if(!EXPORTS[artifact.kind].includes(format))throw new Problem(400,'Formato no disponible para este archivo.')
    const doc=artifact.kind==='doc'?artifact.content.document as DocNode:artifact.kind==='pdf'?pdfToDocument(artifact.content.spec as PdfSpec):undefined
    let data:Buffer,mimeType:string
    if(format==='pdf'){
      const spec=artifact.kind==='doc'&&doc?documentPdf(doc,artifact.palette):artifact.content.spec as PdfSpec
      if(!spec)throw new Problem(409,'Este archivo todavía no tiene páginas para exportar.')
      data=await this.renderer.call('render',spec,artifact.title);mimeType='application/pdf'
    }else if(artifact.kind==='sheet'&&(format==='xlsx'||format==='csv')){data=await exportSheet(artifact.content,format);mimeType=format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8'}
    else if(format==='docx'&&doc){data=await documentWord(doc,artifact.title);mimeType='application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
    else if(format==='md'&&doc){data=Buffer.from(documentMarkdown(doc));mimeType='text/markdown; charset=utf-8'}
    else throw new Problem(409,format==='gdocs'||format==='gsheets'?'Conecta Google Drive para exportar a Google.':'Usa la exportación de este editor.')
    const id=randomUUID(),token=randomBytes(32).toString('base64url'),output=await this.outputs.putBinary(requireUserId()+'/'+artifact.id,id,data,mimeType)
    const job:ExportJob={id,artifactId:artifact.id,version:artifact.version,format,state:'ready',href:'/v1/artifacts/'+artifact.id+'/exports/'+id+'/download?token='+token}
    const record:StoredExport={job,expiresAt:Date.now()+15*60_000,tokenHash:createHash('sha256').update(token).digest('hex'),output}
    const {owner}=await this.artifacts.access(artifact.id)
    await this.artifacts.db.change(async tx=>tx.set(this.artifacts.path(artifact.id,owner)+'/exports/'+id,record))
    return job
  }
  async read(artifactId:string,id:string){const {owner}=await this.artifacts.access(artifactId);const record=await this.artifacts.db.get<StoredExport>(this.artifacts.path(artifactId,owner)+'/exports/'+id);if(!record||record.expiresAt<Date.now())throw new Problem(404,'La descarga ha caducado. Prepárala de nuevo.');return record}
  async download(artifactId:string,id:string,token:string){const record=await this.read(artifactId,id);if(record.tokenHash!==createHash('sha256').update(token).digest('hex'))throw new Problem(404,'Enlace no válido.');return {data:await this.outputs.readBinary(record.output),mime:record.output.mimeType,format:record.job.format}}
}
