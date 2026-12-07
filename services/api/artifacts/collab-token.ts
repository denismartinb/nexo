import { createHmac, timingSafeEqual } from 'node:crypto'
export type CollabTicket={artifactId:string;owner:string;uid:string;name:string;email?:string;perm:'view'|'edit'|'comment';exp:number}
export function signCollab(ticket:CollabTicket,secret:string){const payload=Buffer.from(JSON.stringify(ticket)).toString('base64url');return payload+'.'+createHmac('sha256',secret).update(payload).digest('base64url')}
export function verifyCollab(token:string,secret:string):CollabTicket {
  if(!secret||token.length>4096)throw Error('unauthorized')
  const [payload,sig,...rest]=token.split('.'),expected=createHmac('sha256',secret).update(payload??'').digest()
  const actual=Buffer.from(sig??'','base64url')
  if(rest.length||actual.length!==expected.length||!timingSafeEqual(actual,expected))throw Error('unauthorized')
  const ticket=JSON.parse(Buffer.from(payload,'base64url').toString()) as CollabTicket
  if(!ticket.exp||ticket.exp<Date.now()||ticket.exp>Date.now()+65*60_000||!['edit','view','comment'].includes(ticket.perm)||!/^[\w-]{1,128}$/.test(ticket.artifactId))throw Error('unauthorized')
  return ticket
}
