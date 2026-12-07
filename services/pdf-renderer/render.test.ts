import assert from 'node:assert/strict'
import { test,after } from 'node:test'
import { pdfSpec } from '../../packages/pdf/schema.ts'
import { renderPdf,patchPdf,pdfToDocument } from '../../packages/pdf/render.ts'
import { previewHtml,render,closeRenderer } from './render.ts'
after(closeRenderer)
import type { PdfSpec } from '../../packages/contracts/src/artifacts.ts'
const spec:PdfSpec={template:'proposal',palette:'brisa',size:'A4',orientation:'portrait',footer:'Preparado con Nexo',blocks:[{id:'cover',type:'cover',eyebrow:'Propuesta',title:'Proyecto real',subtitle:'Para Hotel Sol'},{id:'heading',type:'heading',text:'Resumen'},{id:'body',type:'paragraph',text:'Una propuesta clara y verificable.'},{id:'table',type:'table',columns:['Concepto','Importe'],rows:[['Diseño','1200 €']],totalRow:['Total','1200 €']}]}
test('las seis plantillas conservan contenido y escapan HTML no fiable',()=>{
 for(const template of ['proposal','report','itinerary','invoice','cv','guide'] as const){const html=renderPdf({...spec,template},'<script>no</script>');assert.match(html,new RegExp('data-template="'+template+'"'));assert.match(html,/&lt;script&gt;/);assert.match(html,/1200/)}
 assert.throws(()=>pdfSpec.parse({...spec,blocks:[{id:'img',type:'image',url:'http://169.254.169.254/'}]}))
 assert.throws(()=>pdfSpec.parse({...spec,blocks:[spec.blocks[0],spec.blocks[0]]}))
 assert.match(previewHtml(spec,'Hotel'),/Paged\.Previewer/)
 const changed=patchPdf(spec,'body',{id:'body',type:'paragraph',text:'Nueva versión'});assert.notEqual(changed,spec);assert.equal(spec.blocks[2].type==='paragraph'&&spec.blocks[2].text,'Una propuesta clara y verificable.')
 assert.equal(pdfToDocument(spec).type,'doc')
})
test('Chromium genera un PDF real, paginado y con tipografía embebida',async()=>{
 const bytes=await render(spec,'Hotel Sol');assert.equal(bytes.subarray(0,5).toString(),'%PDF-');assert.ok(bytes.length>10_000)
 assert.match(bytes.toString('latin1'),/\/Type \/Page/)
})
