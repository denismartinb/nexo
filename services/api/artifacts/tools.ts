import { z } from 'zod'
import { pdfSpec,pdfBlock } from '../../../packages/pdf/schema.ts'
import { patchPdf } from '../../../packages/pdf/render.ts'
import type { DocNode } from '../../../packages/contracts/src/artifacts.ts'
import { Problem } from '../mission.ts'
import { documentDigest,propose,validateDocument } from './document.ts'
import type { ArtifactStore } from './store.ts'
const id=z.string().regex(/^[\w-]{1,128}$/),version=z.number().int().positive()
export async function executeArtifactTool(artifacts:ArtifactStore,name:string,input:unknown){
  if(name==='pdf_build'){
    const body=z.object({spec:pdfSpec,title:z.string().min(1).max(300),missionId:id.optional()}).parse(input)
    return artifacts.createArtifact({kind:'pdf',title:body.title,palette:body.spec.palette,content:{spec:body.spec},...(body.missionId?{missionId:body.missionId}:{})})
  }
  if(name==='pdf_patch'){
    const body=z.object({artifactId:id,version,blockId:id,block:pdfBlock,summary:z.string().max(300).default('PDF actualizado')}).parse(input)
    return artifacts.changeArtifact(body.artifactId,body.version,body.summary,current=>{
      if(!['pdf','report'].includes(current.kind))throw new Problem(400,'No es un PDF.')
      return {...current,content:{...current.content,spec:patchPdf(pdfSpec.parse(current.content.spec),body.blockId,body.block)}}
    })
  }
  if(name==='doc_propose'){
    const body=z.object({artifactId:id,version,changes:z.array(z.object({from:z.number().int(),to:z.number().int(),insert:z.string().max(40_000)})).min(1).max(50),summary:z.string().min(1).max(300)}).parse(input)
    return artifacts.changeArtifact(body.artifactId,body.version,'Propuesta de Nexo',current=>{
      if(current.kind!=='doc')throw new Problem(400,'No es un documento.')
      const document=current.content.document as DocNode;validateDocument(document)
      return {...current,content:{...current.content,proposal:propose(current.id,document,body.changes,body.summary),proposalDigest:documentDigest(document)}}
    })
  }
  throw new Problem(400,'Herramienta de artefactos desconocida.')
}
