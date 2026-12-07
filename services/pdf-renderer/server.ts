import { createServer } from 'node:http'
import { z } from 'zod'
import { pdfSpec } from '../../packages/pdf/schema.ts'
import { previewHtml, render } from './render.ts'

// Deployed with Cloud Run IAM authentication; never grant allUsers invoker.
createServer(async(req,res)=>{
  if(req.url==='/health'){res.end('ok');return}
  if(req.method!=='POST'||!['/render','/preview'].includes(req.url??'')){res.writeHead(404).end();return}
  try {
    const parts:Buffer[]=[];let size=0
    for await(const chunk of req){size+=chunk.length;if(size>1_000_000){res.writeHead(413).end();return}parts.push(chunk)}
    const {spec,title}=z.object({spec:pdfSpec,title:z.string().max(300)}).parse(JSON.parse(Buffer.concat(parts).toString()))
    if(req.url==='/preview')res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(previewHtml(spec,title))
    else res.writeHead(200,{'Content-Type':'application/pdf','Cache-Control':'no-store'}).end(await render(spec,title))
  }catch(error){res.writeHead(error instanceof z.ZodError?400:503,{'Content-Type':'application/json'}).end(JSON.stringify({error:'No se pudo preparar el PDF.'}))}
}).listen(Number(process.env.PORT??8080))
