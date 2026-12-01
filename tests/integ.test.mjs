import configurationDoorJourney from './agent-configuration-journey.mjs'
import {portalBilling} from './portal-billing.mjs'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {createHmac,timingSafeEqual} from 'node:crypto'
import {harness} from './harness.mjs'
import {clinic,pastVisit} from './clinic.mjs'
import {viewportProof} from './viewport-proof.mjs'

test('BASE-AGENT-006/007/009/010/013: native identity approvals retain risk on retry, real reviews and once-only record effects', {timeout:120000},()=>configurationDoorJourney(process.env.BALM_NATIVE_PROBES?console.log:undefined))

test('scoped keys read only authorized fields, prepare invoices for a human, and lose authority on revocation', {timeout:120000}, async()=>{
 const h=await harness()
 try{
  await h.finishSetup()
  const {service,practitioners:[priya]}=await clinic(h)
  const patient=await h.cmd('client.save',{firstName:'Marisol',lastName:'Diaz',email:'marisol@patient.example'})
  const foreign=await h.cmd('client.save',{firstName:'Other',lastName:'Scheduled',email:'other-scheduled@patient.example'})
  await pastVisit(h,foreign.id,priya,service.id,h.owner,5)
  const visit=await pastVisit(h,patient.id,priya,service.id)
  await h.cmd('appointment.attend',{id:visit},priya.cookie)
  await h.cmd('note.write',{clientId:patient.id,appointmentId:visit,body:'Clinical narrative never belongs in an API feed.'},priya.cookie)
  const key=await h.cmd('agent.create',{label:'Schedule and invoice preparation',scopes:['appointments.read','invoice.prepare']})
  const headers={authorization:'Bearer '+key.token}
  const read=await h.send('/api/balm/agent/appointments',undefined,'',headers)
  assert.equal(read.status,200,read.text);assert.ok(read.value.records.some(a=>a.id===visit))
  const page1=await h.send('/api/balm/agent/appointments?limit=1',undefined,'',headers)
  assert.equal(page1.value.records.length,1);assert.ok(page1.value.nextCursor)
  const page2=await h.send('/api/balm/agent/appointments?limit=1&after='+encodeURIComponent(page1.value.nextCursor),undefined,'',headers)
  assert.equal(page2.value.records.length,1);assert.notEqual(page1.value.records[0].id,page2.value.records[0].id);assert.equal(page2.value.nextCursor,null)
  assert.equal((await h.send('/api/balm/agent/appointments?limit=301',undefined,'',headers)).status,400)
  assert.ok(!read.text.includes('marisol@')&&!read.text.includes('Clinical narrative'))
  for(const path of ['context','patients','charges','payments','other'])assert.equal((await h.send('/api/balm/agent/'+path,undefined,'',headers)).status,403,path)
  assert.equal((await h.send('/api/balm/agent/command',{name:'invoice.prepare',input:{appointmentId:visit}},'',headers)).status,200)
  const invoice=(await h.state()).invoices.find(i=>i.appointment_id===visit)
  assert.equal(invoice.status,'draft')
  assert.equal((await h.send('/api/balm/agent/command',{name:'invoice.approve',input:{id:invoice.id}},'',headers)).status,403)
  assert.equal((await h.send('/api/balm/agent/command',{name:'intake.prepare',input:{title:'Refused',questions:[]}},'',headers)).status,403)
  await h.cmd('invoice.approve',{id:invoice.id})
  await h.cmd('payment.record',{invoiceId:invoice.id,amountCents:9500,reference:'synthetic-balm-201'})
  for(const scope of ['patients','charges','payments']){
   const scoped=await h.cmd('agent.create',{label:scope,scopes:[scope+'.read']})
   const response=await h.send('/api/balm/agent/'+scope,undefined,'',{authorization:'Bearer '+scoped.token})
   assert.equal(response.status,200,response.text)
   assert.ok(response.value.records.length>0)
   assert.ok(!response.text.includes('Clinical narrative')&&!response.text.includes('token_hash'))
  }
  await h.cmd('agent.create',{label:'Invalid clinical scope',scopes:['records.read']},h.owner,400)
  await h.cmd('agent.create',{label:'No scopes',scopes:[]},h.owner,400)
  assert.equal((await h.send('/api/balm/command',{name:'invoice.prepare',input:{appointmentId:visit}},'',headers)).status,401)
  await h.cmd('agent.revoke',{id:key.id})
  assert.equal((await h.send('/api/balm/agent/appointments',undefined,'',headers)).status,401)
  const audit=(await h.db.prepare("SELECT action FROM bm_audit WHERE client_id=?").bind(patient.id).all()).results.map(r=>r.action)
  for(const action of ['integration.appointments_read','integration.patients_read','integration.charges_read','integration.payments_read'])assert.ok(audit.includes(action),action)
 }finally{await h.close()}
})

test('booking webhooks require owner consent and explicit approval, verify raw-body HMAC, and never retry an uncertain send', {timeout:120000}, async()=>{
 const received=[];let fail=false;let redirect=false
 const h=await harness({browserHttps:!!process.env.BALM_UI_SCREENSHOTS,outbound:async request=>{
  assert.equal(request.url,'https://integrations.synthetic-balm.com/bookings')
  const body=await request.text();received.push({body,signature:request.headers.get('balm-signature'),idempotency:request.headers.get('idempotency-key')})
  if(fail)throw Error('Synthetic transport failure after body receipt')
  return new Response(null,{status:redirect?302:204,headers:redirect?{location:'https://other.synthetic-balm.com/'}:{}})
 }})
 try{
  await h.finishSetup()
  const {service,practitioners:[priya]}=await clinic(h)
  const patient=await h.cmd('client.save',{firstName:'Marisol',lastName:'Diaz',email:'marisol@patient.example'})
  const input={url:'https://integrations.synthetic-balm.com/bookings',consent:true}
  await h.cmd('integration.hook.create',{url:input.url},h.owner,400)
  await h.cmd('integration.hook.create',input,priya.cookie,403)
  for(const url of ['http://public.com/','https://127.0.0.1/','https://localhost/','https://x.internal/','https://user:password@public.com/'])await h.cmd('integration.hook.create',{url,consent:true},h.owner,400)
  const hook=await h.cmd('integration.hook.create',input)
  const visit=await pastVisit(h,patient.id,priya,service.id)
  assert.equal(received.length,0,'booking alone never makes an outbound webhook call')
  const state=await h.state();assert.ok(state.integrations.events.some(e=>e.id===visit))
  assert.ok(!JSON.stringify(state).includes(hook.secret))
  const deliver={hookId:hook.id,eventId:visit,confirm:true}
  await h.cmd('integration.hook.deliver',{...deliver,confirm:false},h.owner,400)
  await h.cmd('integration.hook.deliver',deliver,priya.cookie,403)
  assert.equal((await h.cmd('integration.hook.deliver',deliver)).outcome,'accepted')
  const receipt=received[0],parts=Object.fromEntries(receipt.signature.split(',').map(v=>v.split('=')))
  const expected=createHmac('sha256',hook.secret).update(parts.t+'.'+receipt.body).digest()
  assert.ok(timingSafeEqual(expected,Buffer.from(parts.v1,'hex')))
  const event=JSON.parse(receipt.body)
  assert.deepEqual(Object.keys(event).sort(),['appointmentId','createdAt','id','type'])
  assert.equal(event.appointmentId,visit);assert.equal(event.type,'appointment.booked')
  assert.ok(!receipt.body.includes('Marisol')&&!receipt.body.includes('patient.example'))
  await h.cmd('integration.hook.deliver',deliver,h.owner,409)
  assert.equal(received.length,1)
  const uncertain=await pastVisit(h,patient.id,priya,service.id,h.owner,5)
  fail=true
  assert.equal((await h.cmd('integration.hook.deliver',{hookId:hook.id,eventId:uncertain,confirm:true})).outcome,'uncertain')
  await h.cmd('integration.hook.deliver',{hookId:hook.id,eventId:uncertain,confirm:true},h.owner,409)
  assert.equal(received.length,2)
  fail=false;redirect=true
  const redirected=await pastVisit(h,patient.id,priya,service.id,h.owner,8)
  assert.equal((await h.cmd('integration.hook.deliver',{hookId:hook.id,eventId:redirected,confirm:true})).outcome,'refused')
  assert.equal(received.length,3,'redirect target is never fetched')
  await viewportProof(h,[{name:'integration-permissions-and-hooks',path:'/app/agent',cookie:h.owner}])
  await h.cmd('integration.hook.revoke',{id:hook.id})
  const next=await pastVisit(h,patient.id,priya,service.id,h.owner,11)
  await h.cmd('integration.hook.deliver',{hookId:hook.id,eventId:next,confirm:true},h.owner,404)
  assert.equal(received.length,3)
  // Imported booking notifications can be undone only while still unsent.
  const importHook=await h.cmd('integration.hook.create',input)
  const bundle={provider:'webpt',practitionerId:priya.id,serviceId:service.id,files:await Promise.all([
   ['patients','webpt-patient-lists-native.csv'],['appointments','webpt-scheduled-visits-native.csv']
  ].map(async([kind,name])=>({kind,name,csv:await readFile('tests/fixtures/movein/'+name,'utf8')})))}
  const preview=await h.cmd('movein.preview',bundle)
  assert.equal(preview.canApply,true,JSON.stringify(preview.diagnostics))
  const imported=await h.cmd('movein.apply',{...bundle,fingerprint:preview.fingerprint,acceptanceReason:'Reviewed the native patient and visit reports.'})
  const importedVisit=imported.records.find(r=>r.kind==='appointment').target_id
  fail=true
  assert.equal((await h.cmd('integration.hook.deliver',{hookId:importHook.id,eventId:importedVisit,confirm:true})).outcome,'uncertain')
  await h.cmd('movein.undo',{jobId:imported.job.id},h.owner,409)
  const retained=await h.cmd('movein.journal',{jobId:imported.job.id})
  assert.equal(retained.job.state,'applied')
  const patientFiles=await Promise.all(imported.records.filter(r=>r.kind==='patient').map(async r=>{
   const file=await h.send('/api/balm/clients/'+r.target_id,undefined,h.owner)
   assert.equal(file.status,200)
   return file.value
  }))
  assert.ok(patientFiles.some(file=>file.appointments.some(a=>a.id===importedVisit)))
 }finally{await h.close()}
})


test('INTEG-001: a recorded check queues one opaque payment webhook for explicit owner approval', {timeout:120000}, async()=>{
 const received=[]
 const url='https://integrations.synthetic-balm.com/payments'
 const h=await harness({outbound:async request=>{
  received.push({url:request.url,body:await request.text(),signature:request.headers.get('balm-signature')})
  return new Response(null,{status:204})
 }})
 try{
  await h.finishSetup()
  const {service,practitioners:[priya]}=await clinic(h)
  const reception=await h.staff('Robin','reception')
  const patient=await h.cmd('client.save',{firstName:'Marisol',lastName:'Diaz',email:'marisol@patient.example'})
  const bookingHook=await h.cmd('integration.hook.create',{url:'https://integrations.synthetic-balm.com/bookings',consent:true})
  const consent={url,eventType:'payment.posted',consent:true}
  await h.cmd('integration.hook.create',{...consent,consent:false},h.owner,400)
  await h.cmd('integration.hook.create',consent,reception.cookie,403)
  const hook=await h.cmd('integration.hook.create',consent)

  const visit=await pastVisit(h,patient.id,priya,service.id)
  await h.cmd('appointment.attend',{id:visit},priya.cookie)
  const invoice=await h.cmd('invoice.prepare',{appointmentId:visit})
  await h.cmd('invoice.approve',{id:invoice.id})
  const input={invoiceId:invoice.id,amountCents:3500,paymentMethod:'check',reference:'synthetic-check-601'}
  const payment=await h.cmd('payment.record',input,reception.cookie)
  await h.cmd('payment.record',input,reception.cookie,409)
  await h.cmd('payment.record',{...input,amountCents:6001,reference:'synthetic-check-602'},reception.cookie,409)
  assert.equal(received.length,0,'recording a payment does not send a webhook')

  const eventId='payment:'+payment.id
  const state=(await h.state()).integrations
  const events=state.events.filter(event=>event.type==='payment.posted')
  assert.equal(events.length,1)
  assert.equal(events[0].id,eventId)
  assert.equal(events[0].appointment_id,null)
  assert.deepEqual(state.deliveries,[])
  assert.equal((await h.state(reception.cookie)).integrations,null)

  const lateHook=await h.cmd('integration.hook.create',consent)
  const delivery={hookId:hook.id,eventId,confirm:true}
  await h.cmd('integration.hook.deliver',{...delivery,hookId:lateHook.id},h.owner,404)
  await h.cmd('integration.hook.deliver',{...delivery,hookId:bookingHook.id},h.owner,404)
  await h.cmd('integration.hook.deliver',{...delivery,eventId:visit},h.owner,404)
  await h.cmd('integration.hook.deliver',delivery,reception.cookie,403)
  const key=await h.cmd('agent.create',{label:'Recorded payments',scopes:['payments.read']})
  const headers={authorization:'Bearer '+key.token}
  assert.equal((await h.send('/api/balm/agent/command',{name:'integration.hook.deliver',input:delivery},'',headers)).status,403)
  const feed=await h.send('/api/balm/agent/payments',undefined,'',headers)
  assert.equal(feed.status,200)
  assert.deepEqual(feed.value.records.map(record=>record.id),[eventId])
  assert.equal(received.length,0)

  const page=await h.send('/app/agent',undefined,h.owner)
  assert.equal(page.status,200)
  assert.match(page.text,/<option value="payment.posted"[^>]*>Payment posted<\/option>/)
  assert.match(page.text,/<button type="submit">Send approved payment notification<\/button>/)
  assert.ok(page.text.includes(`value="${eventId}"`),'the owner can select the recorded payment event')
  const sendPath='/app/action?name=integration.hook.deliver&returnTo=%2Fapp%2Fagent'
  const unconfirmed=await h.form(sendPath,{hookId:hook.id,eventId},h.owner)
  assert.equal(unconfirmed.status,400)
  assert.equal(received.length,0)
  const sent=await h.form(sendPath,{...delivery,confirm:'on'},h.owner)
  assert.equal(sent.status,303)
  assert.equal(sent.location,'/app/agent')

  assert.equal(received.length,1)
  assert.equal(received[0].url,url)
  const {body,signature}=received[0]
  const parts=Object.fromEntries(signature.split(',').map(value=>value.split('=')))
  const expected=createHmac('sha256',hook.secret).update(parts.t+'.'+body).digest()
  assert.ok(timingSafeEqual(expected,Buffer.from(parts.v1,'hex')))
  assert.deepEqual(JSON.parse(body),{id:eventId,type:'payment.posted',createdAt:events[0].created_at,paymentId:eventId})

  await h.cmd('integration.hook.deliver',delivery,h.owner,409)
  assert.equal(received.length,1)
  const history=(await h.state()).integrations.deliveries
  assert.equal(history.length,1)
  assert.equal(history[0].event_id,eventId)
  assert.equal(history[0].outcome,'accepted')
  const updated=await h.send('/app/agent',undefined,h.owner)
  assert.match(updated.text,/Delivery history/)
  assert.doesNotMatch(updated.text,/Send approved payment notification/)

  const queued = []
  for(let n=0;n<31;n++){
   const check = await h.cmd('payment.record',{...input,amountCents:1,reference:'queue-check-'+n},reception.cookie)
   queued.push('payment:'+check.id)
  }
  const latest = await h.send('/app/agent',undefined,h.owner)
  assert.equal(latest.status,200)
  assert.ok(latest.text.includes(`value="${queued.at(-1)}"`))
  assert.ok(!latest.text.includes(`value="${queued[0]}"`))
  const olderLink = latest.text.match(/href="([^"]+)">Older notifications<\/a>/)
  assert.ok(olderLink,'the owner can reach pending payments beyond the first page')
  const older = await h.send(olderLink[1].replaceAll('&amp;','&').split('#')[0],undefined,h.owner)
  assert.equal(older.status,200)
  assert.ok(older.text.includes(`value="${queued[0]}"`))
  assert.ok(!older.text.includes(`value="${eventId}"`),'approved events stay outside the queue')
  const request = {hookId:hook.id,eventId:queued[0],confirm:'on'}
  const responses = await Promise.all([h.form(sendPath,request,h.owner),h.form(sendPath,request,h.owner)])
  assert.deepEqual(responses.map(result=>result.status).sort(),[303,409])
  assert.equal(received.length,2,'simultaneous approvals send the older event once')
  assert.equal(JSON.parse(received[1].body).paymentId,queued[0])

  const otherClinic=await harness({auth:{OWNER_EMAIL:'other-owner@clinic.example'}})
  try{
   const otherHook=await otherClinic.cmd('integration.hook.create',consent)
   assert.deepEqual((await otherClinic.state()).integrations.events,[])
   await otherClinic.cmd('integration.hook.deliver',{...delivery,hookId:otherHook.id},otherClinic.owner,404)
   assert.equal((await otherClinic.send('/api/balm/agent/payments',undefined,'',headers)).status,401)
   assert.equal((await h.send('/api/balm/state',undefined,otherClinic.owner)).status,401)
  }finally{await otherClinic.close()}
 }finally{await h.close()}
})

test('the payment scope returns one card receipt or posted external movement without duplicating its invoice allocations', {timeout:120000},async()=>{
 const {h,patient}=await portalBilling()
 try{
  const credit=await h.cmd('pay.entry.prepare',{clientId:patient.id,kind:'credit',amount:'30.00',reason:'External prepayment',reference:'synthetic-balm-401',occurredOn:'2026-01-01'})
  await h.cmd('pay.entry.approve',{id:credit.id,sha256:credit.sha256,attest:true})
  const key=await h.cmd('agent.create',{label:'Recorded movements',scopes:['payments.read']})
  const response=await h.send('/api/balm/agent/payments',undefined,'',{authorization:'Bearer '+key.token})
  assert.equal(response.status,200,response.text)
  const receipts=response.value.records.filter(r=>r.client_id===patient.id)
  assert.equal(receipts.filter(r=>r.kind==='card_payment').length,1)
  assert.equal(receipts.find(r=>r.kind==='card_payment').amount_cents,9500)
  assert.equal(receipts.filter(r=>r.id==='account:'+credit.id).length,1)
  assert.equal(receipts.find(r=>r.id==='account:'+credit.id).amount_cents,3000)
  assert.equal(receipts.length,2,'card and credit allocations are not counted as additional payments')
  assert.ok(!response.text.includes('receipt_base64')&&!response.text.includes('payment_intent')&&!response.text.includes('card_last4'))
 }finally{await h.close()}
})
