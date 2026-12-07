import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from './test-fixture.ts'
import { asUser } from './user-context.ts'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { RunnerStore } from './runner-store.ts'
import { ArtifactStore } from './artifacts/store.ts'
import { ArtifactExports } from './artifacts/exports.ts'
import { sheetApply } from './artifact-editing.ts'
import { editRequest } from './artifacts/requests.ts'
import type { ApiContext } from './services.ts'
const env={NEXO_AUTH_MODE:'local',NEXO_STORE:'memory',NEXO_MODEL:'scripted',NODE_ENV:'test'}
const content={tabs:[{id:'main',name:'Datos',frozenRows:0,cols:[{width:120}],cells:{A1:{v:4}}}]}
test('API integrada: rutas sheet/canvas, concurrencia y exportaciones de la versión elegida',async()=>{
 const app=createApp(loadConfig(env)),server=app.listen(0,'127.0.0.1');await once(server,'listening')
 const base='http://127.0.0.1:'+(server.address() as {port:number}).port
 const call=(path:string,body?:unknown)=>fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
 try{
  const created=await call('/v1/artifacts',{kind:'sheet',title:'Datos',content});assert.equal(created.status,201);const sheet=await created.json(),path='/v1/artifacts/'+sheet.id
  assert.equal((await call(path+'/sheet')).status,200)
  const ops=[{op:'set',tab:'main',a1:'A1',cell:{v:42}}]
  assert.equal((await call(path+'/sheet',{version:99,summary:'Cambio',ops})).status,409)
  const changed=await call(path+'/sheet',{version:1,summary:'Cambio',ops});assert.equal(changed.status,200);assert.equal((await changed.json()).artifact.version,2)
  for(const [version,expected] of [[1,'"4"'],[2,'"42"']]){
   const response=await call(path+'/exports',{format:'csv',version});assert.equal(response.status,201);const job=await response.json(),download=await call(job.href)
   assert.equal(download.status,200);assert.match(download.headers.get('content-type')??'',/text\/csv/);assert.equal((await download.text()).replace(/^\uFEFF/,''),expected)
  }
  const canvas=await (await call('/v1/artifacts',{kind:'canvas',title:'Lienzo',content:{nodes:[]}})).json()
  const patch=await call('/v1/artifacts/'+canvas.id+'/canvas',{version:1,summary:'Forma',set:[],remove:[],add:[{id:'rect',type:'rect',name:'Forma',x:0,y:0,w:100,h:100,fill:'#abcdef'}]})
  assert.equal(patch.status,200);assert.equal((await patch.json()).artifact.content.nodes[0].id,'rect')
  assert.equal((await call('/v1/artifacts/'+canvas.id+'/canvas')).status,200)
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
test('exportaciones: lector puede descargar, nunca editar; el token no omite ACL ni revocación',async()=>{
 const config=loadConfig(env),store=new ArtifactStore(new RunnerStore(config)),exports=new ArtifactExports(store,config)
 const first=await store.createArtifact({kind:'sheet',title:'Datos',content})
 const artifact=await store.changeArtifact(first.id,1,'Compartir',a=>({...a,collaborators:[{email:'reader@example.org',name:'Reader',color:'#000',perm:'view'}]}))
 const job=await exports.create(artifact,'xlsx'),token=new URL(job.href!,'http://localhost').searchParams.get('token')!
 await asUser({uid:'reader',email:'reader@example.org'},async()=>{
  assert.equal((await store.readArtifact(first.id)).access,'view')
  assert.equal((await exports.download(first.id,job.id,token)).data.subarray(0,2).toString(),'PK')
  await assert.rejects(sheetApply(store,{artifactId:first.id,version:2,summary:'No',ops:[{op:'set',tab:'main',a1:'A1',cell:{v:9}}]}),{status:404})
 })
 await asUser({uid:'stranger',email:'stranger@example.org'},async()=>assert.rejects(exports.download(first.id,job.id,token),{status:404}))
 await store.changeArtifact(first.id,2,'Revocar',a=>({...a,collaborators:[]}))
 await asUser({uid:'reader',email:'reader@example.org'},async()=>assert.rejects(exports.download(first.id,job.id,token),{status:404}))
})
test('peticiones del visor se despachan a operaciones tipadas de hoja y lienzo',async()=>{
 const store=new ArtifactStore(new RunnerStore(loadConfig(env))),sheet=await store.createArtifact({kind:'sheet',title:'Datos',content})
 let calls=0;const context={gemini:{prompt:async()=>{calls++;return JSON.stringify({summary:'Actualizado',ops:[{op:'set',tab:'main',a1:'A1',cell:{v:8}}]})}}} as unknown as ApiContext
 await assert.rejects(editRequest(store,context,sheet,'Cambia',{kind:'sheet',sheet:'missing',range:'A1',label:'A1'}),{status:400});assert.equal(calls,0)
 const edited=await editRequest(store,context,sheet,'Cambia a ocho',{kind:'sheet',sheet:'main',range:'A1',label:'A1'});assert.equal(edited.artifact.version,2)
 assert.equal((edited.artifact.content.tabs as typeof content.tabs)[0].cells.A1.v,8)
 const canvas=await store.createArtifact({kind:'canvas',title:'Lienzo',content:{nodes:[{id:'rect',type:'rect',name:'Forma',x:0,y:0,w:100,h:100}]}})
 context.gemini.prompt=async()=>JSON.stringify({summary:'Azul',set:[{nodeId:'rect',props:{fill:'#123456'}}],add:[],remove:[]})
 const result=await editRequest(store,context,canvas,'Hazlo azul',{kind:'canvas',nodeIds:['rect'],label:'Forma'});assert.equal(result.artifact.version,2)
 assert.equal((result.artifact.content.nodes as {fill:string}[])[0].fill,'#123456')
})
