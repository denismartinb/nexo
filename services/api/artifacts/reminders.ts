import { createHash } from 'node:crypto'
import type { ArtifactRecord,DocNode } from '../../../packages/contracts/src/artifacts.ts'
import { currentUser } from '../user-context.ts'
import type { ArtifactStore } from './store.ts'
const hash=(text:string)=>createHash('sha256').update(text).digest('hex')
type Reminder={id:string;ruleId:string;artifactId:string;title:string;preview:string;at:number;state:'fired';emailHash:string}
const collection=(store:ArtifactStore)=>store.db.user('_artifact_reminders')+'/tasks'
export async function syncDocumentReminders(store:ArtifactStore,artifact:ArtifactRecord,owner:string){
  if(artifact.kind!=='doc')return
  const allowed=new Set([artifact.ownerEmail,...artifact.collaborators.map(c=>c.email)].filter((email):email is string=>Boolean(email)).map(email=>email.toLowerCase())),items:Reminder[]=[]
  let ordinal=0
  function text(node:DocNode):string{return node.type==='mention'?'@'+String(node.attrs?.label??''):node.text??node.content?.map(text).join(' ')??''}
  function visit(node:DocNode){
    if(node.type==='taskItem'){
      const taskId=String(node.attrs?.taskId??'task-'+ordinal++),assigned=new Set<string>()
      function mention(child:DocNode){if(child.type==='mention')assigned.add(String(child.attrs?.id??'').toLowerCase());child.content?.forEach(mention)}
      node.content?.forEach(mention)
      if(!node.attrs?.checked)for(const email of assigned)if(allowed.has(email)){
        const id=hash(artifact.id+':'+taskId+':'+email)
        items.push({id,ruleId:id,artifactId:artifact.id,title:artifact.title,preview:text(node).slice(0,600),at:artifact.updatedAt,state:'fired',emailHash:hash(email)})
      }
    }
    node.content?.forEach(visit)
  }
  visit(artifact.content.document as DocNode)
  const previous=await store.db.list<Reminder>(collection(store),[{field:'artifactId',op:'==',value:artifact.id}]),checkpoint=store.path(artifact.id,owner)+'/reminders/checkpoint'
  await store.db.change(async tx=>{
    const saved=await tx.get<{version:number}>(checkpoint);if(saved&&saved.version>=artifact.version)return
    for(const item of previous)if(!items.some(next=>next.id===item.id))tx.delete(collection(store)+'/'+item.id)
    for(const item of items)tx.set(collection(store)+'/'+item.id,item)
    tx.set(checkpoint,{version:artifact.version})
  })
}
export async function documentReminders(store:ArtifactStore){
  const email=currentUser()?.email;if(!email)return []
  const candidates=await store.db.list<Reminder>(collection(store),[{field:'emailHash',op:'==',value:hash(email.toLowerCase())}])
  const visible=await Promise.all(candidates.map(async item=>{try{await store.access(item.artifactId);const {emailHash:_,...value}=item;return value}catch{return undefined}}))
  return visible.filter(item=>item!==undefined)
}
