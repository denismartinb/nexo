import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import { PdfViewer } from './PdfViewer'
import s from './ArtifactViewer.module.css'
import { lazy,Suspense } from 'react'
const DocumentEditor=lazy(()=>import('./DocumentEditor').then(module=>({default:module.DocumentEditor})))

export function ArtifactBody({artifact,readOnly,onChange}:{artifact:ArtifactRecord;readOnly:boolean;onChange:(value:ArtifactRecord)=>void}) {
  if(artifact.kind==='pdf'||artifact.kind==='report')return <PdfViewer artifact={artifact} readOnly={readOnly}/>
  if(artifact.kind==='doc')return <Suspense fallback={<p role="status" className={s.status}>Abriendo el documento…</p>}><DocumentEditor key={artifact.id} artifact={artifact} readOnly={readOnly} onChange={onChange}/></Suspense>
  return <p className={s.status}>Abre este archivo desde su editor.</p>
}
