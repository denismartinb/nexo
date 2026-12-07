import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ArrowUpRight, FileText, Plus } from 'lucide-react'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'
import { request,post,sessionUserKey } from '../client'
import { artifactCopy as c } from '../copy/artifacts-es'
import { ArtifactViewer } from './ArtifactViewer'
import s from './ArtifactViewer.module.css'

export function ArtifactCards({missionId,revision}:{missionId:string;revision:number}) {
  const [opened,setOpened]=useState<ArtifactRecord>(),[error,setError]=useState(false)
  const artifacts=useQuery({queryKey:['artifacts-v21',sessionUserKey(),missionId,revision],queryFn:({signal})=>request<ArtifactRecord[]>('artifacts?missionId='+encodeURIComponent(missionId),{signal})})
  useEffect(()=>{const listener=(event:Event)=>setOpened((event as CustomEvent<ArtifactRecord>).detail);window.addEventListener('nexo:open-artifact',listener);return()=>window.removeEventListener('nexo:open-artifact',listener)},[])
  async function create(){setError(false);try{const artifact=await post<ArtifactRecord>('artifacts',{kind:'doc',title:c.emptyDoc,missionId,content:{document:{type:'doc',content:[{type:'paragraph'}]}}});await artifacts.refetch();setOpened(artifact)}catch{setError(true)}}
  return <div className={s.cards}>{artifacts.data?.map(artifact=><button key={artifact.id} className={s.card} onClick={()=>setOpened(artifact)}><FileText/><span><small>{c.kinds[artifact.kind]} · v{artifact.version}</small><strong>{artifact.title}</strong><small>{artifact.summary}</small></span><ArrowUpRight size={18}/></button>)}
    <button className={s.pill} onClick={()=>void create()}><Plus size={13}/> {c.newDoc}</button>{error&&<p role="alert">{c.openError}</p>}
    {opened&&<ArtifactViewer key={opened.id} artifact={opened} onClose={()=>{setOpened(undefined);void artifacts.refetch()}}/>}
  </div>
}
