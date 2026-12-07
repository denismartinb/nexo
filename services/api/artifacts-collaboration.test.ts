import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { TiptapTransformer } from '@hocuspocus/transformer'
import { test } from './test-fixture.ts'
import { loadConfig } from './config.ts'
import { RunnerStore } from './runner-store.ts'
import { ArtifactStore } from './artifacts/store.ts'
import { ArtifactCollaboration } from './artifacts/collaboration.ts'
import { signCollab } from './artifacts/collab-token.ts'
import type { DocNode } from '../../packages/contracts/src/artifacts.ts'
test('Yjs real: dos clientes convergen, un lector no escribe y el servidor persiste',async()=>{
 const secret='collaboration-test-secret-long-enough',config=loadConfig({NEXO_STORE:'memory',NEXO_MODEL:'scripted',NEXO_AUTH_MODE:'local',NEXO_COLLAB_SECRET:secret})
 const store=new ArtifactStore(new RunnerStore(config)),artifact=await store.createArtifact({kind:'doc',title:'Acta',content:{document:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Original'}]}]}}})
 const collaboration=new ArtifactCollaboration(store,config),server=createServer();collaboration.register(server);server.listen(0,'127.0.0.1');await once(server,'listening')
 const url='ws://127.0.0.1:'+(server.address() as {port:number}).port+'/v1/collaboration'
 const clients:{provider:HocuspocusProvider;doc:Y.Doc}[]=[]
 async function connect(perm:'view'|'edit'){
  const doc=new Y.Doc();let synced!:()=>void;const ready=new Promise<void>(resolve=>synced=resolve)
  const options={url,name:artifact.id,document:doc,WebSocketPolyfill:WebSocket,token:signCollab({artifactId:artifact.id,uid:'test-user',owner:'test-user',name:'Test',perm,exp:Date.now()+60_000},secret),onSynced:()=>synced()}
  const provider=new HocuspocusProvider(options)
  clients.push({provider,doc});await Promise.race([ready,delay(5000).then(()=>{throw Error('No sincronizó')})]);return doc
 }
 const text=(doc:Y.Doc)=>(TiptapTransformer.fromYdoc(doc,'default') as DocNode).content?.[0].content?.[0].text
 try{
  const writer=await connect('edit'),reader=await connect('view');assert.equal(text(writer),'Original');assert.equal(text(reader),'Original')
  const ytext=(writer.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText;ytext.insert(0,'Cambio ')
  const until=Date.now()+5000;while(text(reader)!=='Cambio Original'&&Date.now()<until)await delay(25)
  assert.equal(text(reader),'Cambio Original')
  const blocked=(reader.getXmlFragment('default').get(0) as Y.XmlElement).get(0) as Y.XmlText;blocked.insert(0,'No autorizado ');await delay(100)
  assert.equal(text(writer),'Cambio Original')
  const savedBy=Date.now()+5000;let saved=await store.readArtifact(artifact.id)
  while((saved.content.document as DocNode).content?.[0].content?.[0].text!=='Cambio Original'&&Date.now()<savedBy){await delay(50);saved=await store.readArtifact(artifact.id)}
  assert.equal((saved.content.document as DocNode).content?.[0].content?.[0].text,'Cambio Original')
 }finally{for(const client of clients){client.provider.destroy();client.doc.destroy()}collaboration.engine.closeConnections();await delay(50);await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
