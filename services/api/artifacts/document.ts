import { createHash, randomUUID } from 'node:crypto'
import { getSchema } from '@tiptap/core'
import { Transform } from '@tiptap/pm/transform'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Mention from '@tiptap/extension-mention'
import Image from '@tiptap/extension-image'
import { Document, Packer, Paragraph, TextRun, HeadingLevel,ImageRun } from 'docx'
import { imageSize } from 'image-size'
import type { DocNode, EditProposal, PdfSpec } from '../../../packages/contracts/src/artifacts.ts'
import { Problem } from '../mission.ts'

export const documentExtensions=[StarterKit,TaskList,TaskItem.extend({addAttributes(){return {...this.parent?.(),taskId:{default:null}}}}).configure({nested:true}),Mention,Image.configure({allowBase64:true})]
export const documentSchema = getSchema(documentExtensions)
export const documentDigest = (doc:DocNode) => createHash('sha256').update(JSON.stringify(doc)).digest('hex')
export function validateDocument(doc:DocNode) { const node=documentSchema.nodeFromJSON(doc);node.check();if(node.content.size>250_000||Buffer.byteLength(JSON.stringify(doc))>700_000)throw new Problem(413,'El documento es demasiado grande.');node.descendants(child=>{if(child.type.name==='image'&&!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(String(child.attrs.src)))throw new Problem(400,'Inserta una imagen desde tu dispositivo.')});return node }
export function propose(artifactId:string,document:DocNode,changes:EditProposal['changes'],summary:string):EditProposal {
  const node=validateDocument(document),ordered=[...changes].sort((a,b)=>a.from-b.from)
  if(!ordered.length||ordered.length>50||ordered.some((c,i)=>!Number.isInteger(c.from)||!Number.isInteger(c.to)||c.from<1||c.to<c.from||c.to>=node.content.size||(i>0&&c.from<ordered[i-1].to)||c.insert.length>40_000))throw new Problem(400,'Selección no válida.')
  return {id:randomUUID(),artifactId,summary,changes:ordered,state:'proposed',createdAt:Date.now()}
}
export function resolveProposal(document:DocNode,proposal:EditProposal,decision:'accepted'|'rejected',digest:string):{document:DocNode;proposal:EditProposal} {
  if(proposal.state!=='proposed')throw new Problem(409,'Esta propuesta ya está resuelta.')
  if(documentDigest(document)!==digest)return {document,proposal:{...proposal,state:'stale'}}
  const transform=new Transform(validateDocument(document))
  if(decision==='accepted')for(const change of [...proposal.changes].sort((a,b)=>b.from-a.from)) {
    if(change.insert)transform.replaceWith(change.from,change.to,documentSchema.text(change.insert));else transform.delete(change.from,change.to)
  }
  transform.doc.check()
  return {document:transform.doc.toJSON() as DocNode,proposal:{...proposal,state:decision}}
}
export function documentMarkdown(doc:DocNode):string {
  function render(node:DocNode,depth=0):string {
    let inner=node.content?.map(child=>render(child,depth+(node.type==='bulletList'||node.type==='orderedList'?1:0))).join('')??node.text??''
    if(node.type==='text')for(const mark of node.marks??[]){if(mark.type==='bold')inner='**'+inner+'**';if(mark.type==='italic')inner='*'+inner+'*';if(mark.type==='strike')inner='~~'+inner+'~~';if(mark.type==='code')inner='`'+inner+'`'}
    switch(node.type){
      case 'heading':return '#'.repeat(Math.min(6,Number(node.attrs?.level)||2))+' '+inner+'\n\n'
      case 'paragraph':return inner+'\n\n'
      case 'taskItem':return '- ['+(node.attrs?.checked?'x':' ')+'] '+inner.trim()+'\n'
      case 'listItem':return '  '.repeat(Math.max(0,depth-1))+'- '+inner.trim()+'\n'
      case 'hardBreak':return '\n'
      case 'mention':return '@'+String(node.attrs?.label??node.attrs?.id??'')
      case 'image':return '!['+String(node.attrs?.alt??'Imagen')+']('+String(node.attrs?.src??'')+')\n\n'
      case 'blockquote':return inner.trim().split('\n').map(line=>'> '+line).join('\n')+'\n\n'
      case 'codeBlock':return '```\n'+inner+'\n```\n\n'
      default:return inner
    }
  }
  return render(doc).trim()+'\n'
}
export function documentPdf(doc:DocNode,palette:PdfSpec['palette']):PdfSpec {
  return {template:'guide',palette,size:'A4',orientation:'portrait',footer:'Preparado con Nexo',blocks:(doc.content??[]).map((node,index)=>node.type==='image'?{id:'doc-'+index,type:'image' as const,url:String(node.attrs?.src),caption:String(node.attrs?.alt??'')}:{id:'doc-'+index,
    type:node.type==='heading'?'heading' as const:'paragraph' as const,text:documentMarkdown({type:'doc',content:[{...node,type:node.type==='heading'?'paragraph':node.type}]}).trim()})}
}
export async function documentWord(doc:DocNode,title:string) {
  const paragraphs:Paragraph[]=[]
  function visit(node:DocNode,bullet=false,task?:boolean) {
    if(node.type==='image'){const match=/^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(String(node.attrs?.src??''));if(match){const data=Buffer.from(match[2],'base64'),size=imageSize(data),scale=Math.min(1,500/(size.width??500));if(match[1]!=='webp')paragraphs.push(new Paragraph({children:[new ImageRun({type:match[1]==='jpeg'?'jpg':'png',data,transformation:{width:(size.width??500)*scale,height:(size.height??300)*scale}})]}))}return}
    if(node.type==='taskItem'){for(const child of node.content??[])visit(child,false,Boolean(node.attrs?.checked));return}
    if(node.type==='listItem'){for(const child of node.content??[])visit(child,true);return}
    if(node.type==='paragraph'||node.type==='heading') {
      const runs:TextRun[]=[]
      if(task!==undefined)runs.push(new TextRun(task?'☑ ':'☐ '))
      function text(n:DocNode){if(n.type==='mention')runs.push(new TextRun('@'+String(n.attrs?.label??n.attrs?.id??'')));else if(n.type==='text')runs.push(new TextRun({text:n.text??'',bold:n.marks?.some(m=>m.type==='bold'),italics:n.marks?.some(m=>m.type==='italic'),strike:n.marks?.some(m=>m.type==='strike')}));else if(n.type==='hardBreak')runs.push(new TextRun({break:1}));else n.content?.forEach(text)}
      node.content?.forEach(text)
      const headings=[HeadingLevel.HEADING_1,HeadingLevel.HEADING_2,HeadingLevel.HEADING_3]
      paragraphs.push(new Paragraph({children:runs,...(node.type==='heading'?{heading:headings[Math.min(2,(Number(node.attrs?.level)||1)-1)]}:{}),...(bullet?{bullet:{level:0}}:{})}));return
    }
    node.content?.forEach(child=>visit(child,bullet,task))
  }
  visit(doc)
  return Packer.toBuffer(new Document({title,creator:'Nexo',description:'Preparado con Nexo',sections:[{children:paragraphs}]}))
}
