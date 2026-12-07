import type { ArtifactRecord,ArtifactSelection } from '../../../../packages/contracts/src/artifacts'
import type { SheetTab,SheetChart,CanvasNode } from '../../../../packages/contracts/src/editing'
import { PdfViewer } from './PdfViewer'
import s from './ArtifactViewer.module.css'
import { lazy,Suspense } from 'react'
import { useArtifactSelection } from './selection'
const DocumentEditor=lazy(()=>import('./DocumentEditor').then(module=>({default:module.DocumentEditor})))
const SheetEditor=lazy(()=>import('../artifacts/SheetEditor').then(module=>({default:module.SheetEditor})))
const CanvasEditor=lazy(()=>import('../artifacts/CanvasEditor').then(module=>({default:module.CanvasEditor})))

export function ArtifactBody({artifact,readOnly,historical=false,onChange,onRequest}:{artifact:ArtifactRecord;readOnly:boolean;historical?:boolean;onChange:(value:ArtifactRecord)=>void;onRequest?:(text:string,selection?:ArtifactSelection)=>void|Promise<void>}) {
  const {setSelection}=useArtifactSelection(),key=artifact.id+(historical?':v'+artifact.version:'')+String(readOnly)
  if(artifact.kind==='pdf'||artifact.kind==='report')return <PdfViewer artifact={artifact} readOnly={readOnly}/>
  if(artifact.kind==='doc')return <Suspense fallback={<p role="status" className={s.status}>Abriendo el documento…</p>}><DocumentEditor key={artifact.id} artifact={artifact} historical={historical} readOnly={readOnly} onChange={onChange}/></Suspense>
  if(artifact.kind==='sheet')return <Suspense fallback={<p role="status" className={s.status}>Abriendo la hoja…</p>}><SheetEditor key={key} artifactId={artifact.id} title={artifact.title} initialTabs={artifact.content.tabs as SheetTab[]} initialCharts={artifact.content.charts as SheetChart[]|undefined} initialVersion={artifact.version} live={!historical} readOnly={readOnly} onSaved={onChange} onContextChange={setSelection} onRequest={onRequest}/></Suspense>
  if(artifact.kind==='canvas')return <Suspense fallback={<p role="status" className={s.status}>Abriendo el lienzo…</p>}><CanvasEditor key={key} artifactId={artifact.id} initialNodes={artifact.content.nodes as CanvasNode[]} initialVersion={artifact.version} live={!historical} readOnly={readOnly} onSaved={onChange} onContextChange={setSelection} onRequest={onRequest}/></Suspense>
  return <p className={s.status}>Abre este archivo desde su editor.</p>
}
