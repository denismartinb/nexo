import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from './test-fixture.ts'
import { ArtifactStore } from './artifacts/store.ts'
import { RunnerStore } from './runner-store.ts'
import { loadConfig } from './config.ts'
import { asUser } from './user-context.ts'
import { documentDigest,documentMarkdown,documentWord,propose,resolveProposal } from './artifacts/document.ts'
import { executeArtifactTool } from './artifacts/tools.ts'
import { signCollab,verifyCollab } from './artifacts/collab-token.ts'
import { createApp } from './app.ts'
import type { DocNode } from '../../packages/contracts/src/artifacts.ts'
const local={NEXO_STORE:'memory',NEXO_MODEL:'scripted',NEXO_AUTH_MODE:'local'}
const doc:DocNode={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Contrato original'}]}]}
const make=()=>new ArtifactStore(new RunnerStore(loadConfig(local)))
test('artefactos: aislamiento, versiones inmutables, concurrencia y restauración',async()=>{
 const store=make(),first=await store.createArtifact({kind:'doc',title:'Contrato',content:{document:doc}})
 await assert.rejects(asUser({uid:'other',email:'other@example.org'},()=>store.readArtifact(first.id)),{status:404})
 const writes=await Promise.allSettled([store.changeArtifact(first.id,1,'A',a=>({...a,title:'A'})),store.changeArtifact(first.id,1,'B',a=>({...a,title:'B'}))])
 assert.equal(writes.filter(v=>v.status==='fulfilled').length,1)
 assert.equal((await store.readArtifact(first.id,1)).title,'Contrato')
 assert.equal((await store.restoreArtifact(first.id,1,2)).version,3)
 assert.equal((await store.listVersions(first.id)).length,3)
})
test('artefactos: permisos de colaboradores sin permitir editar a lectores',async()=>{
 const store=make(),first=await store.createArtifact({kind:'doc',title:'Contrato',content:{document:doc}})
 await store.changeArtifact(first.id,1,'Compartido',a=>({...a,collaborators:[{email:'reader@example.org',name:'Lector',perm:'view',color:'#000'}]}))
 await asUser({uid:'reader',email:'reader@example.org'},async()=>{assert.equal((await store.readArtifact(first.id)).id,first.id);await assert.rejects(store.changeArtifact(first.id,2,'No',a=>a),{status:404})})
})
test('documento: la propuesta conserva original hasta aceptar y detecta cambios obsoletos',async()=>{
 const proposal=propose('a',doc,[{from:1,to:9,insert:'Acuerdo'}],'Más claro')
 assert.equal(documentMarkdown(doc),'Contrato original\n')
 assert.equal(documentMarkdown(resolveProposal(doc,proposal,'accepted',documentDigest(doc)).document),'Acuerdo original\n')
 const newer={...doc,content:[{type:'paragraph',content:[{type:'text',text:'Cambio humano'}]}]}
 assert.equal(resolveProposal(newer,proposal,'accepted',documentDigest(doc)).proposal.state,'stale')
 assert.equal((await documentWord(doc,'Contrato')).subarray(0,2).toString(),'PK')
})
test('herramientas: doc_propose no modifica contenido; rechaza selección fuera de rango',async()=>{
 const store=make(),first=await store.createArtifact({kind:'doc',title:'Acta',content:{document:doc}})
 const value=await executeArtifactTool(store,'doc_propose',{artifactId:first.id,version:1,changes:[{from:1,to:9,insert:'Acuerdo'}],summary:'Más claro'})
 assert.deepEqual(value.content.document,doc)
 assert.equal((value.content.proposal as {state:string}).state,'proposed')
 await assert.rejects(executeArtifactTool(store,'doc_propose',{artifactId:first.id,version:2,changes:[{from:1,to:900,insert:'No'}],summary:'Fuera'}),{status:400})
})
test('colaboración: firma, vencimiento, archivo y permisos son comprobados',()=>{
 const key='a'.repeat(32),token=signCollab({artifactId:'doc-1',owner:'owner',uid:'reader',name:'Lector',perm:'view',exp:Date.now()+60_000},key)
 assert.equal(verifyCollab(token,key).perm,'view');assert.throws(()=>verifyCollab(token+'x',key));assert.throws(()=>verifyCollab(token,'different'))
 assert.throws(()=>verifyCollab(signCollab({artifactId:'doc-1',owner:'owner',uid:'reader',name:'Lector',perm:'edit',exp:Date.now()-1},key),key))
})
test('API real: crear, guardar, exportar Word, compartir y revocar un enlace',async()=>{
 const app=createApp(loadConfig(local)),server=app.listen(0,'127.0.0.1');await once(server,'listening')
 const origin='http://127.0.0.1:'+(server.address() as {port:number}).port
 const call=async(path:string,body?:unknown,method='POST')=>fetch(origin+path,{method:body===undefined?'GET':method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})
 try{
  const response=await call('/v1/artifacts',{kind:'doc',title:'Prueba',content:{document:doc}});assert.equal(response.status,201);const artifact=await response.json()
  const exportResponse=await call('/v1/artifacts/'+artifact.id+'/exports',{format:'docx',version:1});assert.equal(exportResponse.status,201)
  const job=await exportResponse.json(),download=await call(job.href);assert.equal(download.status,200);assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0,2).toString(),'PK')
  const sharedResponse=await call('/v1/artifacts/'+artifact.id+'/share',{link:{enabled:true,perm:'view'},version:1},'PUT');assert.equal(sharedResponse.status,200)
  const shared=await sharedResponse.json(),path=new URL(shared.url).pathname,preview=await call(path);assert.equal(preview.status,200);assert.match(preview.headers.get('content-security-policy')??'',/sandbox/)
  assert.match(await preview.text(),/Contrato original/)
  assert.equal((await call('/v1/artifacts/'+artifact.id+'/share',{link:{enabled:false,perm:'view'},version:shared.artifact.version},'PUT')).status,200)
  assert.equal((await call(path)).status,404)
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
