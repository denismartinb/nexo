import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import { currentUser } from '../user-context.ts'
import { Problem } from '../mission.ts'
import type { ArtifactStore } from './store.ts'
type Comment={id:string;author:string;userId:string;text:string;at:number}
export function registerArtifactComments(app:Express,store:ArtifactStore){
 const id=z.string().regex(/^[\w-]{1,128}$/)
 app.get('/v1/artifacts/:id/comments',async(req,res)=>{const key=id.parse(req.params.id),{owner}=await store.access(key);res.json((await store.db.list<Comment>(store.path(key,owner)+'/comments')).sort((a,b)=>a.at-b.at))})
 app.post('/v1/artifacts/:id/comments',async(req,res)=>{
  const key=id.parse(req.params.id),{owner,record}=await store.access(key),user=currentUser()!,permission=owner===user.uid?'edit':record.collaborators.find(c=>c.email.toLowerCase()===user.email.toLowerCase())?.perm
  if(permission!=='edit'&&permission!=='comment')throw new Problem(403,'Este archivo es de solo lectura.')
  const {text}=z.object({text:z.string().trim().min(1).max(4000)}).parse(req.body),comment:Comment={id:randomUUID(),author:user.name??user.email,userId:user.uid,text,at:Date.now()}
  await store.db.change(async tx=>tx.set(store.path(key,owner)+'/comments/'+comment.id,comment));res.status(201).json(comment)
 })
}
