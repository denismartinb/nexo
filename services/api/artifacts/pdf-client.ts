import { GoogleAuth } from 'google-auth-library'
import type { PdfSpec } from '../../../packages/contracts/src/artifacts.ts'
import { Problem } from '../mission.ts'
export class PdfRenderer {
  private auth=new GoogleAuth()
  private readonly url:string|undefined
  constructor(url:string|undefined){this.url=url}
  async call(operation:'render'|'preview',spec:PdfSpec,title:string){
    if(!this.url)throw new Problem(503,'La preparación de PDF aún no está disponible.')
    const local=/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(this.url)
    const headers=local?{}:await (await this.auth.getIdTokenClient(this.url)).getRequestHeaders()
    const response=await fetch(this.url+'/'+operation,{method:'POST',headers:{...Object.fromEntries(new Headers(headers as HeadersInit)), 'Content-Type':'application/json'},body:JSON.stringify({spec,title}),signal:AbortSignal.timeout(30_000)})
    if(!response.ok)throw new Problem(503,'No se pudo preparar el PDF. Inténtalo de nuevo.')
    return Buffer.from(await response.arrayBuffer())
  }
}
