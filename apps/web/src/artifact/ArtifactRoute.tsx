import { useEffect,useState } from 'react'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import { request } from '../client'
import { ArtifactViewer } from './ArtifactViewer'
import s from './ArtifactViewer.module.css'
export function ArtifactRoute({id}:{id:string}){
  const [record,setRecord]=useState<ArtifactRecord>(),[error,setError]=useState(false)
  useEffect(()=>{const controller=new AbortController();void request<ArtifactRecord>('artifacts/'+encodeURIComponent(id),{signal:controller.signal}).then(setRecord).catch(()=>{if(!controller.signal.aborted)setError(true)});return()=>controller.abort()},[id])
  if(error)return <main className={s.status}><h1>Este archivo no está disponible</h1><p>Comprueba que has abierto la invitación con tu cuenta.</p><a href="/">Volver a Inicio</a></main>
  if(!record)return <p className={s.status} role="status">Abriendo el archivo…</p>
  return <ArtifactViewer artifact={record} onClose={()=>window.location.assign('/')}/>
}
