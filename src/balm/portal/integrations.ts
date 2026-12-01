import type { Bindings } from '../../auth.server'
import { audit, commit, guard, human, id, insist, integer, now, one, rows, stmt, text, type Actor, type Data } from '../domain/model'
import { managedInstall } from '../payments/stripe-api'
import { seal, unseal } from '../scribe/seal'

export const keyScopes = ['migration.prepare','finance.reconcile.prepare','context.read','appointments.read','patients.read','charges.read','payments.read','invoice.prepare','reminder.prepare','intake.prepare'] as const
export const legacyScopes = ['context.read','invoice.prepare','reminder.prepare','intake.prepare']
type KeyActor = Actor & { keyId?: string; keyScopes?: string[] }
export function requireScope(who: Actor, scope: string) {
  insist(who.role==='agent' && (who as KeyActor).keyScopes?.includes(scope),'key_scope_refused',403)
  who.keyScope=scope
}
export async function scopedRead(db: D1Database, who: Actor, kind: string,input:Data={}) {
  requireScope(who,kind+'.read')
  const limit=integer(input.limit??100,'page_limit',1,300),after=input.after===undefined?'':text(input.after,'cursor',100)
  const tables: Record<string,string> = {
    appointments:'SELECT a.id,a.client_id,a.practitioner_id,a.service_id,a.start_at,a.end_at,a.status FROM bm_appointments a JOIN bm_clients c ON c.id=a.client_id WHERE c.erased_at IS NULL',
    patients:'SELECT id,first_name,last_name,date_of_birth,email,phone FROM bm_clients WHERE erased_at IS NULL',
    charges:'SELECT i.id,i.client_id,i.appointment_id,i.number,i.status,i.amount_cents,i.approved_at FROM bm_invoices i JOIN bm_clients c ON c.id=i.client_id WHERE c.erased_at IS NULL',
    payments:`SELECT 'payment:'||p.id AS id,i.client_id,p.invoice_id,p.amount_cents,p.recorded_at,CASE WHEN p.amount_cents<0 THEN 'payer_recoupment' ELSE 'recorded_payment' END AS kind FROM bm_invoice_payments p JOIN bm_invoices i ON i.id=p.invoice_id JOIN bm_clients c ON c.id=i.client_id WHERE c.erased_at IS NULL AND p.card_payment_id IS NULL AND p.account_entry_id IS NULL
      UNION ALL SELECT 'card:'||p.id AS id,p.client_id,p.invoice_id,p.amount_cents,p.succeeded_at AS recorded_at,'card_payment' AS kind FROM bm_card_payments p JOIN bm_clients c ON c.id=p.client_id WHERE c.erased_at IS NULL AND p.status='succeeded'
      UNION ALL SELECT 'account:'||e.id AS id,e.client_id,e.invoice_id,e.amount_cents,e.posted_at AS recorded_at,e.kind FROM bm_posted_account_entries e JOIN bm_clients c ON c.id=e.client_id WHERE c.erased_at IS NULL`,
  }
  insist(kind in tables,'not_found',404)
  const found=await rows(db,`SELECT * FROM (${tables[kind]}) WHERE id>? ORDER BY id LIMIT ?`,after,limit+1),list=found.slice(0,limit)
  await commit(db,who,[...await keyGuard(db,who,kind+'.read'),...Array.from(new Set(list.map(r=>kind==='patients'?r.id:r.client_id))).map(clientId=>audit(db,who,'integration.'+kind+'_read',clientId,who.keyId??null))])
  return {records:list,limit,nextCursor:found.length>limit?list.at(-1)!.id:null}
}

/** A second key check in the read and write batch closes revocation races. */
export async function keyGuard(db: D1Database, who: Actor, scope: string) {
 const key=(who as KeyActor).keyId
 insist(key,'agent_credential_required',401)
 return [guard(db,`EXISTS(SELECT 1 FROM bm_agent_keys k JOIN oa_operators o ON o.id=k.owner_id WHERE k.id=? AND k.revoked_at IS NULL AND k.expires_at>?
   AND o.status='active' AND o.role='owner' AND o.version=k.owner_version AND (k.scopes IS NULL OR EXISTS(SELECT 1 FROM json_each(k.scopes) WHERE value=?)))`,key,Date.now(),scope)]
}
const bookingPosted = 'appointment.booked'
const paymentPosted = 'payment.posted'
type EventType = typeof bookingPosted | typeof paymentPosted
type Hook = { id: string; url: string; consent_at: string; created_at: string; revoked_at: string | null; event_type: EventType }
type IntegrationEvent = { id: string; appointment_id: string | null; created_at: string; type: EventType }
type Delivery = { id: string; hook_id: string; event_id: string; outcome: string; response_status: number | null; approved_at: string }

const eventTypeSql = `CASE WHEN e.payment_id IS NULL THEN '${bookingPosted}' ELSE '${paymentPosted}' END`
const liveEvents = 'bm_integration_events e JOIN bm_clients c ON c.id=e.client_id'
const eligibleEvent = `c.erased_at IS NULL AND e.delivery_authority=1 AND e.created_at>=h.consent_at AND h.event_type=(${eventTypeSql})`
const eventFields = `e.id,CASE WHEN e.payment_id IS NULL THEN e.appointment_id END AS appointment_id,e.created_at,${eventTypeSql} AS type`
const reviewLimit = 30

const owner=(who:Actor)=>{human(who);insist(who.role==='owner','only_the_owner_manages_integrations',403)}
export async function integrationState(db:D1Database,who:Actor,review?:URLSearchParams) {
 if(who.role!=='owner')return null
 const [hooks, bookings, payments, deliveries] = await Promise.all([
  rows<Hook>(db, 'SELECT id,url,consent_at,created_at,revoked_at,event_type FROM bm_integration_hooks WHERE owner_id=? ORDER BY created_at DESC', who.id),
  rows<IntegrationEvent>(db, `SELECT e.id,e.appointment_id,e.created_at,'${bookingPosted}' AS type FROM ${liveEvents} WHERE c.erased_at IS NULL AND e.payment_id IS NULL ORDER BY e.created_at DESC,e.id LIMIT 30`),
  rows<IntegrationEvent>(db, `SELECT e.id,NULL AS appointment_id,e.created_at,'${paymentPosted}' AS type FROM ${liveEvents} WHERE c.erased_at IS NULL AND e.payment_id IS NOT NULL ORDER BY e.created_at DESC,e.id LIMIT 30`),
  rows<Delivery>(db, 'SELECT d.id,d.hook_id,d.event_id,d.outcome,d.response_status,d.approved_at FROM bm_integration_deliveries d JOIN bm_integration_hooks h ON h.id=d.hook_id WHERE h.owner_id=? ORDER BY d.approved_at DESC LIMIT 100', who.id),
 ])
 const pending = review ? await Promise.all(hooks.filter(hook=>!hook.revoked_at).map(async hook=>{
  const cursor = review.get('webhook')===hook.id ? review.get('before') : null
  const [beforeAt,beforeId] = (cursor ?? '').slice(0,150).split(',')
  const before = beforeAt && beforeId
  const found = await rows<IntegrationEvent>(db,`SELECT ${eventFields}
    FROM bm_integration_hooks h CROSS JOIN ${liveEvents}
    WHERE h.id=? AND h.owner_id=? AND h.owner_version=? AND h.revoked_at IS NULL AND ${eligibleEvent}
      AND NOT EXISTS(SELECT 1 FROM bm_integration_deliveries d WHERE d.hook_id=h.id AND d.event_id=e.id)
      ${before ? 'AND (e.created_at,e.id)<(?,?)' : ''}
    ORDER BY e.created_at DESC,e.id DESC LIMIT ?`,hook.id,who.id,who.operatorVersion,
    ...(before ? [beforeAt,beforeId] : []),reviewLimit+1)
  const events = found.slice(0,reviewLimit), last = events.at(-1)
  return {hookId:hook.id,events,older:found.length>reviewLimit && last ? `${last.created_at},${last.id}` : null,hasCursor:!!before}
 })) : []
 return {hooks,events:[...bookings,...payments],deliveries,pending}
}
function destination(value:unknown) {
 let url:URL
 try{url=new URL(text(value,'webhook_url',1000))}catch{insist(false,'use_a_public_https_webhook_address')}
 const host=url!.hostname.toLowerCase()
 insist(url!.protocol==='https:'&&!url!.username&&!url!.password&&!url!.hash&&(!url!.port||url!.port==='443')
   && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)
   && !/(^|\.)(localhost|local|internal|test|invalid|example)$/.test(host),'use_a_public_https_webhook_address')
 return url!.href
}
export async function integrationCommand(env:Bindings,who:Actor,name:string,input:Data) {
 owner(who)
 const db=env.DB
 if(name==='integration.hook.create') {
  insist(input.consent===true||input.consent==='on','confirm_you_authorize_this_webhook')
  const {eventType = bookingPosted} = input
  insist(eventType === bookingPosted || eventType === paymentPosted, 'invalid_webhook_event_type')
  const url=destination(input.url),key=id(),secret=id()+id(),at=now()
  await commit(db,who,[stmt(db,'INSERT INTO bm_integration_hooks(id,owner_id,owner_version,url,secret_sealed,consent_at,created_at,event_type) VALUES(?,?,?,?,?,?,?,?)',key,who.id,who.operatorVersion,url,await seal(env.SESSION_SECRET,'balm-integration:'+key,secret),at,at,eventType),audit(db,who,'integration.hook_created',null,key)])
  return {id:key,secret}
 }
 if(name==='integration.hook.revoke') {
  const key=text(input.id,'webhook',100)
  await commit(db,who,[stmt(db,'UPDATE bm_integration_hooks SET revoked_at=? WHERE id=? AND owner_id=? AND revoked_at IS NULL',now(),key,who.id),audit(db,who,'integration.hook_revoked',null,key)])
  return {revoked:true}
 }
 insist(name==='integration.hook.deliver','unknown_command',404)
 insist(!managedInstall(env),'webhooks_are_not_available_yet_on_RER_Managed',409)
 insist(input.confirm===true||input.confirm==='on','confirm_this_webhook_notification')
 const hookId=text(input.hookId,'webhook',100),eventId=text(input.eventId,'webhook_event',100)
 const available = `EXISTS(SELECT 1 FROM bm_integration_hooks h JOIN oa_operators o ON o.id=h.owner_id, ${liveEvents}
   WHERE h.id=? AND h.owner_id=? AND h.owner_version=o.version AND o.role='owner' AND o.status='active'
   AND h.revoked_at IS NULL AND e.id=? AND ${eligibleEvent})`
 const hook=await one<Pick<Hook, 'url' | 'consent_at' | 'event_type'> & { secret_sealed: string }>(db,'SELECT url,consent_at,event_type,secret_sealed FROM bm_integration_hooks WHERE id=? AND owner_id=? AND revoked_at IS NULL',hookId,who.id)
 const event=await one<IntegrationEvent & { client_id: string }>(db,`SELECT ${eventFields},e.client_id FROM ${liveEvents} WHERE e.id=? AND c.erased_at IS NULL AND e.delivery_authority=1`,eventId)
 insist(hook&&event&&event.type===hook.event_type&&event.created_at>=hook.consent_at,'webhook_notification_not_available',404)
 const deliveryId=id(),at=now()
 // One durable attempt. Unknown outcomes need review and are never retried.
 await commit(db,who,[guard(db,available,hookId,who.id,eventId),
  stmt(db,"INSERT INTO bm_integration_deliveries(id,hook_id,event_id,approved_by,approved_at,outcome) VALUES(?,?,?,?,?,'pending')",deliveryId,hookId,eventId,who.email,at),audit(db,who,'integration.delivery_approved',event.client_id,eventId)])
 const secret=await unseal(env.SESSION_SECRET,'balm-integration:'+hookId,hook.secret_sealed)
 insist(secret,'webhook_key_unavailable',409)
 const body=JSON.stringify(event.type===paymentPosted
  ? {id:event.id,type:event.type,createdAt:event.created_at,paymentId:event.id}
  : {id:event.id,type:event.type,createdAt:event.created_at,appointmentId:event.appointment_id})
 const time=String(Math.floor(Date.now()/1000)),key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign'])
 const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(time+'.'+body))),b=>b.toString(16).padStart(2,'0')).join('')
 let outcome='uncertain',status:number|null=null
 await commit(db,who,[guard(db,available,hookId,who.id,eventId)])
 try {
  const response=await fetch(destination(hook.url),{method:'POST',headers:{'content-type':'application/json','balm-signature':`t=${time},v1=${signature}`,'idempotency-key':deliveryId},body,redirect:'manual',signal:AbortSignal.timeout(10000)})
  status=response.status;outcome=response.ok?'accepted':response.status>=500?'uncertain':'refused'
  await response.body?.cancel()
 }catch{ /* No retry: the destination might have received the bytes. */ }
 await commit(db,who,[stmt(db,'UPDATE bm_integration_deliveries SET outcome=?,response_status=?,finished_at=? WHERE id=? AND outcome=\'pending\'',outcome,status,now(),deliveryId),audit(db,who,'integration.delivery_'+outcome,event.client_id,eventId)])
 return {id:deliveryId,outcome,status}
}
