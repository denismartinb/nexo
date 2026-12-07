import type { Server } from 'node:http'
import { Hocuspocus } from '@hocuspocus/server'
import { TiptapTransformer } from '@hocuspocus/transformer'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import type { ArtifactRecord,DocNode,EditProposal } from '../../../packages/contracts/src/artifacts.ts'
import { asUser } from '../user-context.ts'
import type { Config } from '../config.ts'
import { verifyCollab,type CollabTicket } from './collab-token.ts'
import { ArtifactStore } from './store.ts'
import { documentDigest,validateDocument,documentExtensions } from './document.ts'

const extensions=documentExtensions
/** One authoritative process per shard; configure a single replica until Redis is enabled. */
export class ArtifactCollaboration {
  readonly engine:Hocuspocus
  private bases=new Map<string,{owner:string;digest:string}>()
  constructor(store:ArtifactStore,config:Config){
    const identity=(ticket:CollabTicket)=>({uid:ticket.owner,email:'collaboration@internal'})
    this.engine=new Hocuspocus({quiet:true,debounce:800,maxDebounce:3000,
      onAuthenticate:async({token,documentName,connectionConfig})=>{
        const ticket=verifyCollab(token,config.env.NEXO_COLLAB_SECRET??'')
        if(ticket.artifactId!==documentName)throw Error('unauthorized')
        const record=await store.db.get<ArtifactRecord>(store.path(documentName,ticket.owner))
        if(!record)throw Error('unauthorized')
        const permission=ticket.uid===ticket.owner?'edit':record.collaborators.find(c=>c.email.toLowerCase()===ticket.email?.toLowerCase())?.perm
        if(!permission)throw Error('unauthorized')
        connectionConfig.readOnly=ticket.perm!=='edit'||permission!=='edit'
        return {ticket}
      },
      beforeHandleMessage:async({context,connection})=>{const ticket=context.ticket as CollabTicket;if(ticket.exp<Date.now())throw Error('expired');if(ticket.uid!==ticket.owner){const record=await store.db.get<ArtifactRecord>(store.path(ticket.artifactId,ticket.owner)),permission=record?.collaborators.find(c=>c.email.toLowerCase()===ticket.email?.toLowerCase())?.perm;if(!permission)throw Error('unauthorized');connection.readOnly=ticket.perm!=='edit'||permission!=='edit'}},
      onLoadDocument:async({documentName,context})=>{
        const ticket=context.ticket as CollabTicket,artifact=await asUser(identity(ticket),()=>store.readArtifact(documentName))
        if(artifact.kind!=='doc')throw Error('not a document')
        const document=artifact.content.document as DocNode,digest=documentDigest(document)
        this.bases.set(documentName,{owner:ticket.owner,digest})
        const saved=await store.db.get<{state:string;digest:string}>(store.path(documentName,ticket.owner)+'/collaboration/state')
        if(saved?.digest===digest){const ydoc=new Y.Doc();Y.applyUpdate(ydoc,Buffer.from(saved.state,'base64'));return ydoc}
        return TiptapTransformer.toYdoc(document,'default',extensions)
      },
      onStoreDocument:async({documentName,document})=>{
        const base=this.bases.get(documentName);if(!base)return
        const json=TiptapTransformer.fromYdoc(document,'default') as DocNode;validateDocument(json)
        const digest=documentDigest(json)
        await asUser({uid:base.owner,email:'collaboration@internal'},async()=>{
          const current=await store.readArtifact(documentName),currentDigest=documentDigest(current.content.document as DocNode)
          if(currentDigest!==digest){
            if(currentDigest!==base.digest){this.engine.closeConnections(documentName);throw Error('Document changed; reconnect to load the current version.')}
            await store.changeArtifact(documentName,current.version,'Documento guardado',record=>{
              const proposal=record.content.proposal as EditProposal|undefined
              return {...record,content:{...record.content,document:json,...(proposal?.state==='proposed'?{proposal:{...proposal,state:'stale'}}:{})}}
            })
          }
          const state=Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64')
          if(state.length>700_000)throw Error('Document history too large')
          await store.db.change(async tx=>tx.set(store.path(documentName)+'/collaboration/state',{state,digest}))
          base.digest=digest
        })
      },
      afterUnloadDocument:async({documentName})=>{this.bases.delete(documentName)},
    })
  }
  replace(id:string,json:DocNode){
    const current=this.engine.documents.get(id);if(!current)return
    const next=TiptapTransformer.toYdoc(json,'default',extensions),fragment=current.getXmlFragment('default')
    current.transact(()=>{fragment.delete(0,fragment.length);fragment.insert(0,next.getXmlFragment('default').toArray().filter((item):item is Y.XmlElement|Y.XmlText=>item instanceof Y.XmlElement||item instanceof Y.XmlText).map(item=>item.clone()))},'nexo-api')
    next.destroy()
  }
  register(server:Server){
    const sockets=new WebSocketServer({noServer:true,maxPayload:900_000,perMessageDeflate:false})
    server.on('upgrade',(request,socket,head)=>{
      if(!request.url?.startsWith('/v1/collaboration'))return
      sockets.handleUpgrade(request,socket,head,ws=>this.engine.handleConnection(ws,request))
    })
  }
}
