import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {clinic,pastVisit,visitDate} from './clinic.mjs'
import {payerEobPdf} from './manual-payer-journey.mjs'

export const institutionalInstructions={billType:'741',revenueMappings:[{code:'97110',revenueCode:'0420'},{code:'97140',revenueCode:'0420'}],planSpanCode:'74',enrollmentReference:'synthetic-balm-301 owner-recorded agency enrollment',source:'synthetic-balm-302 synthetic payer guide; structural test only',active:true,attest:true}
export async function institutionalFixture(h,{historical=false,multipleCodes=false}={}){
 await h.finishSetup()
 const {service,practitioners:[priya]}=await clinic(h)
 await h.cmd('staff.save',{id:priya.id,name:'Priya Shah',email:priya.email,role:'practitioner',credentials:'PT',active:true})
 await h.cmd('pay.npi.save',{staffId:priya.id,npi:'1234567893'})
 await h.cmd('insurance.settings.save',{billingNpi:'1234567893',taxId:'123456789',address:'100 Synthetic St',city:'Austin',state:'TX',postalCode:'78701',senderId:'SYNTHETICBALM',contactName:'Synthetic Billing',contactPhone:'5125550100'})
 const payerInput={name:'Synthetic Medicare',payerId:'SYNTHETICMC',receiverId:'SYNTHETICMC',medicare:true,unitMethod:'cms',fees:[{code:'97110',cents:3500},{code:'97140',cents:2500}]}
 const payer=await h.cmd('insurance.payer.save',payerInput)
 await h.cmd('insurance.enrollment.save',{payerId:payer.id,practitionerId:priya.id,taxonomy:'225100000X',active:true})
 const patient=await h.cmd('client.save',{firstName:'Synthetic',lastName:'Institutional',dateOfBirth:'1950-01-01'})
 const policyInput={clientId:patient.id,payerId:payer.id,memberId:'synthetic-balm-303',relationship:'18',patientSex:'F',address:'200 Synthetic St',city:'Austin',state:'TX',postalCode:'78701',startsOn:'1980-01-01',endsOn:'2099-12-31'}
 const policy=await h.cmd('insurance.policy.save',policyInput)
 const appointmentId=await pastVisit(h,patient.id,priya,service.id)
 if(historical)await h.db.prepare('UPDATE bm_appointments SET start_at=?,end_at=? WHERE id=?').bind('1990-01-02T02:00:00Z','1990-01-02T02:45:00Z',appointmentId).run()
 const serviceDate=await visitDate(h,appointmentId),year=Number(serviceDate.slice(0,4))
 // Historical custody uses the supported minimum year only for unrelated annual settings.
 if(year>=2000)await h.cmd('insurance.medicare.settings.save',{year,therapyGroup:'pt_slp',thresholdCents:250000,reviewCents:300000,publishedOn:year+'-01-01',source:'synthetic-balm-304 synthetic annual settings'})
 await h.cmd('appointment.attend',{id:appointmentId})
 const note=await h.cmd('note.write',{clientId:patient.id,appointmentId,body:'Synthetic signed treatment original',charges:[{code:'97110',minutes:23},{code:'97140',minutes:15}]},priya.cookie)
 await h.cmd('note.sign',{id:note.id,revision:1,signature:'Priya Shah',attest:true},priya.cookie)
 await h.cmd('pay.codes.save',{appointmentId,icd10:multipleCodes?['M25.561','M25.562']:['M25.561']})
 const invoice=await h.cmd('invoice.prepare',{appointmentId});await h.cmd('invoice.approve',{id:invoice.id})
 const planInput={clientId:patient.id,noteId:note.id,diagnoses:'M25.561',shortTermGoals:'Synthetic walking goal',longTermGoals:'Synthetic mobility goal',frequencyPerWeek:2,durationWeeks:6,interventions:'Synthetic strengthening',startDate:new Date(Date.parse(serviceDate+'T00:00:00Z')-7*86400000).toISOString().slice(0,10),physicianName:'Synthetic Physician',physicianEmail:['synthetic-balm-305','example.test'].join('@'),signature:'Priya Shah',credentials:'PT',attest:true}
 const plan=await h.cmd('plan.send',planInput,priya.cookie)
 const signed=await h.form('/plan/'+plan.token,{name:'Synthetic Physician',credentials:'MD',npi:'1234567893',attest:'on'})
 assert.equal(signed.status,303)
 const planRecord=(await h.send('/api/balm/clients/'+patient.id,undefined,h.owner)).value.plans.find(p=>p.id===plan.id)
 const occurrences=multipleCodes?[
  {code:'29',date:serviceDate},{code:'11',date:planInput.startDate},{code:'35',date:serviceDate},
  {code:'17',date:serviceDate},{code:'30',date:planInput.startDate},
 ]:[{code:'29',date:serviceDate}]
 const visitInput={appointmentId,policyId:policy.id,planId:plan.id,attendingFirst:'Synthetic',attendingLast:'Physician',attendingNpi:'1234567893',patientStatus:'01',occurrences,source:'synthetic-balm-306 synthetic occurrence instruction',attest:true}
 const input={appointmentId,policyId:policy.id,claimFormat:'837I'}
 const file=async(cookie=h.owner)=>(await h.send('/api/balm/clients/'+patient.id,undefined,cookie)).value
 return {service,priya,payer,payerInput,patient,policy,policyInput,appointmentId,serviceDate,note,invoice,plan,planInput,planRecord,visitInput,input,file,multipleCodes}
}
export function inspectInstitutionalFile(body,c,claimId){
 assert.equal(body.slice(0,3),'ISA');assert.equal(body[105],'~','ISA has the fixed-width envelope length')
 const segments=body.trim().split('~').filter(Boolean).map(s=>s.split('*')),find=name=>segments.find(s=>s[0]===name),all=name=>segments.filter(s=>s[0]===name)
 assert.equal(find('ISA')[15],'T','structural exports never assert production qualification')
 assert.equal(find('IEA')[2],find('ISA')[13]);assert.equal(find('IEA')[1],'1')
 assert.equal(find('GS')[1],'HC');assert.equal(find('GS')[8],'005010X223A2');assert.equal(find('GE')[2],find('GS')[6]);assert.equal(find('GE')[1],'1')
 assert.deepEqual(find('ST'),['ST','837','0001','005010X223A2'])
 const start=segments.findIndex(s=>s[0]==='ST'),end=segments.findIndex(s=>s[0]==='SE')
 assert.equal(Number(find('SE')[1]),end-start+1);assert.equal(find('SE')[2],find('ST')[2])
 assert.deepEqual(all('HL'),[['HL','1','','20','1'],['HL','2','1','22','0']])
 assert.ok(all('NM1').some(s=>s[1]==='IL'&&s[3]==='INSTITUTIONAL'&&s[4]==='SYNTHETIC'&&s[9]==='SYNTHETIC-BALM-303'))
 assert.ok(all('NM1').some(s=>s[1]==='85'&&s[9]==='1234567893'))
 assert.ok(all('NM1').some(s=>s[1]==='PR'&&s[9]==='SYNTHETICMC'))
 assert.ok(all('NM1').some(s=>s[1]==='71'&&s[3]==='PHYSICIAN'&&s[4]==='SYNTHETIC'&&s[9]==='1234567893'))
 assert.ok(all('NM1').some(s=>s[1]==='82'&&s[3]==='SHAH'&&s[9]==='1234567893'))
 const clm=find('CLM');assert.equal(clm[1],claimId);assert.equal(clm[2],'95.00');assert.equal(clm[5],'74:A:1')
 assert.deepEqual(clm.slice(6),['','A','Y','I'],'institutional CLM06 is not used; assignment and release indicators retain their positions')
 assert.equal(all('PRV').length,0,'the institutional rendering loop has no PRV segment')
 assert.deepEqual(find('CL1'),['CL1','','','01'])
 assert.deepEqual(all('SV2'),[['SV2','0420','HC:97110:GP','70.00','UN','2'],['SV2','0420','HC:97140:GP','25.00','UN','1']])
 assert.equal(all('SV1').length,0)
 const day=c.serviceDate.replaceAll('-',''),startDay=c.planInput.startDate.replaceAll('-',''),through=new Date(Date.parse(c.planInput.startDate+'T00:00:00Z')+41*86400000).toISOString().slice(0,10).replaceAll('-','')
 assert.ok(all('DTP').some(s=>s[1]==='434'&&s[2]==='RD8'&&s[3]===day+'-'+day))
 assert.deepEqual(all('DTP').filter(s=>s[1]==='472').map(s=>s.slice(2)),[['D8',day],['D8',day]])
 assert.deepEqual(all('HI'),[
  ['HI','ABK:M25561'],
  ...(c.multipleCodes?[['HI','ABF:M25562']]:[]),
  ['HI','BI:74:RD8:'+startDay+'-'+through],
  c.multipleCodes?['HI','BH:29:D8:'+day,'BH:11:D8:'+startDay,'BH:35:D8:'+day,'BH:17:D8:'+day,'BH:30:D8:'+startDay]:['HI','BH:29:D8:'+day],
 ],'principal HI02 is unused, other diagnoses are separate, and occurrences share one HI after the occurrence span')
 assert.deepEqual(all('LX'),[['LX','1'],['LX','2']]);assert.equal(new Set(all('REF').filter(s=>s[1]==='6R').map(s=>s[2])).size,2)
 return createHash('sha256').update(body).digest('hex')
}

function inspectUb04(body,c){
 const fields=new Map([...body.matchAll(/<span data-fl="([^"]+)" style="left:([\d.]+)pt;top:([\d.]+)pt;[^"]+">([^<]+)<\/span>/g)]
  .map(([,locator,left,top,value])=>[locator,[Number(left),Number(top),value]]))
 const date=iso=>iso.slice(5,7)+iso.slice(8,10)+iso.slice(2,4)
 const day=date(c.serviceDate),start=date(c.planInput.startDate),through=date(c.planRecord.content.certifiedThrough)
 assert.match(body,/@page\{size:letter;margin:0\}/)
 assert.match(body,/@media print\{\.instructions\{display:none\}\}/)
 for(const [locator,expected] of Object.entries({
  '4':[545,65,'0741'],'6-from':[431,86,day],'6-through':[476,86,day],
  '31a-code':[44,150,'29'],'31a-date':[63,150,day],'32a-code':[109,150,'11'],'32a-date':[128,150,start],
  '31b-code':[44,161,'30'],'31b-date':[63,161,start],
  '35a-code':[302,150,'74'],'35a-from':[321,150,start],'35a-through':[366,150,through],
  '42-1':[44,236,'0420'],'44-1':[235,236,'97110GP'],'45-1':[332,236,day],'46-1':[377,236,'2'],
  '47-1-dollars':[428,236,'70'],'47-1-cents':[476,236,'00'],
  '42-2':[44,246.74,'0420'],'44-2':[235,246.74,'97140GP'],'46-2':[377,246.74,'1'],
  '47-2-dollars':[428,246.74,'25'],'47-2-cents':[476,246.74,'00'],
  '42-3':[44,257.47,'0001'],'47-3-dollars':[428,257.47,'95'],'47-3-cents':[476,257.47,'00'],
  '59a':[211,537,'18'],'60a':[231,537,'SYNTHETIC-BALM-303'],'67':[51,612,'M25561'],'67A':[102.56,612,'M25562'],
  '76-npi':[426,645,'1234567893'],
 }))assert.deepEqual(fields.get(locator),expected,'UB-04 locator '+locator)
 assert.doesNotMatch(body,/Synthetic walking goal|Synthetic signed treatment original/)
}

export async function institutionalJourney(h){
 const c=await institutionalFixture(h,{multipleCodes:true}),biller=await h.staff('InstitutionalBiller','biller'),reception=await h.staff('InstitutionalDesk','reception')
 const originalLedger=(await c.file()).billing.ledger
 await h.cmd('insurance.claim.prepare',c.input,h.owner,409)
 await h.cmd('insurance.institutional.settings',{...institutionalInstructions,billType:'751'},h.owner,400)
 await h.cmd('insurance.institutional.settings',{...institutionalInstructions,revenueMappings:[{code:'97110',revenueCode:'420'}]},h.owner,400)
 for(const cookie of [biller.cookie,reception.cookie,c.priya.cookie]){
  await h.cmd('insurance.institutional.settings',institutionalInstructions,cookie,403)
  await h.cmd('insurance.institutional.visit',c.visitInput,cookie,403)
 }
 const settingsForm={...institutionalInstructions,attest:'on',active:'on',revenueLines:'97110 0420\n97140 0420'};delete settingsForm.revenueMappings
 assert.equal((await h.form('/app/action?name=insurance.institutional.settings&returnTo=%2Fapp%2Fclinic',settingsForm,h.owner)).status,303)
 await h.cmd('insurance.claim.prepare',c.input,h.owner,409)
 await h.cmd('insurance.institutional.visit',{...c.visitInput,occurrences:[{code:'29',date:'2099-01-01'}]},h.owner,400)
 const other=await h.cmd('client.save',{firstName:'Synthetic',lastName:'Other',dateOfBirth:'1950-01-01'})
 const otherPolicy=await h.cmd('insurance.policy.save',{...c.policyInput,clientId:other.id,memberId:'synthetic-balm-307'})
 await h.cmd('insurance.institutional.visit',{...c.visitInput,policyId:otherPolicy.id},h.owner,404)
 await h.cmd('insurance.institutional.visit',{...c.visitInput,attendingNpi:'0000000000'},h.owner,400)
 const visitForm={...c.visitInput,attest:'on',occurrenceLines:c.visitInput.occurrences.map(o=>o.code+' '+o.date).join('\n')};delete visitForm.occurrences
 assert.equal((await h.form('/app/action?name=insurance.institutional.visit&returnTo='+encodeURIComponent('/app/clients/'+c.patient.id),visitForm,h.owner)).status,303)
 await h.cmd('insurance.claim.prepare',{...c.input,policyId:otherPolicy.id},h.owner,404)
 const enrollment={payerId:c.payer.id,practitionerId:c.priya.id,taxonomy:'225100000X'}
 await h.cmd('insurance.enrollment.save',{...enrollment,active:false})
 const claim=await h.cmd('insurance.claim.prepare',c.input,biller.cookie);assert.equal(claim.status,'draft');assert.equal(claim.amountCents,9500)
 const printUrl='/api/balm/insurance/ub-04/'+claim.id,clientPath='/app/clients/'+c.patient.id
 const printLink=`href="${printUrl}" target="_blank" rel="noopener">Print UB-04 overlay`
 const clientPage=async cookie=>(await h.send(clientPath,undefined,cookie)).text
 assert.equal((await h.send(printUrl,undefined,biller.cookie)).status,409)
 assert.ok(!(await clientPage(h.owner)).includes(printLink))
 await h.cmd('insurance.enrollment.save',{...enrollment,active:true})
 assert.equal((await h.cmd('insurance.claim.scrub',{id:claim.id},biller.cookie)).status,'ready')
 assert.equal(claim.snapshot.institutional.plan.sha256,c.planRecord.sha256)
 assert.ok(!JSON.stringify(claim.snapshot.institutional).includes('Synthetic walking goal'))
 const currentClaim=async()=>(await c.file()).insurance.claims.find(q=>q.id===claim.id)
 const beforePrint=await currentClaim(),outboundBeforePrint=h.outboundRequests.length
 assert.ok((await clientPage(h.owner)).includes(printLink))
 assert.ok((await clientPage(biller.cookie)).includes(printLink))
 assert.equal((await h.send(printUrl)).status,401)
 for(const person of [reception,c.priya]){
  assert.equal((await h.send(printUrl,undefined,person.cookie)).status,403)
  assert.ok(!(await clientPage(person.cookie)).includes(printLink))
 }
 assert.equal((await h.send('/api/balm/insurance/ub-04/missing',undefined,biller.cookie)).status,404)
 const printed=await h.send(printUrl,undefined,biller.cookie)
 assert.equal(printed.status,200)
 assert.equal(printed.headers.get('content-type'),'text/html; charset=utf-8')
 assert.match(printed.headers.get('cache-control'),/no-store/)
 assert.match(printed.headers.get('content-disposition'),/^inline; filename="UB-04.html"$/)
 inspectUb04(printed.text,c)
 assert.equal((await h.send(printUrl,undefined,h.owner)).text,printed.text,'owner and biller reprint the same bytes')
 assert.deepEqual(await currentClaim(),beforePrint,'printing leaves the reviewed claim unchanged')
 assert.ok((await c.file()).audit.some(a=>a.action==='insurance.ub04_opened'&&a.subject_id===claim.id))
 assert.equal(h.outboundRequests.length,outboundBeforePrint,'printing makes no outbound request')
 assert.doesNotMatch(printed.text,/data-fl="48-/)
 await h.cmd('insurance.medicare.service.save',{id:claim.id,code:'97140',coverage:'statutory_exclusion'},c.priya.cookie)
 const noncovered=await h.send(printUrl,undefined,biller.cookie)
 assert.equal(noncovered.status,200)
 assert.match(noncovered.text,/data-fl="47-3-dollars"[^>]*>95<\/span>/)
 assert.match(noncovered.text,/data-fl="48-2-dollars"[^>]*>25<\/span>.*data-fl="48-2-cents"[^>]*>00<\/span>/)
 assert.match(noncovered.text,/data-fl="48-3-dollars"[^>]*>25<\/span>.*data-fl="48-3-cents"[^>]*>00<\/span>/)
 assert.doesNotMatch(noncovered.text,/data-fl="48-1-/)
 await h.cmd('insurance.medicare.service.save',{id:claim.id,code:'97140',coverage:'covered'},c.priya.cookie)
 assert.equal((await h.send(printUrl,undefined,biller.cookie)).text,printed.text)
 await h.cmd('insurance.claim.prepare',{...c.input,claimFormat:'837P'},h.owner,409)
 await h.cmd('insurance.claim.correct',{id:claim.id,claimFormat:'837P'},h.owner,409)
 // Changes are reviewed on the existing claim; originals cannot be silently rebuilt in a batch.
 await h.cmd('insurance.institutional.settings',{...institutionalInstructions,revenueMappings:[...institutionalInstructions.revenueMappings.slice(0,1),{code:'97140',revenueCode:'0430'}]})
 const stalePrint=await h.send(printUrl,undefined,h.owner)
 assert.equal(stalePrint.status,409)
 assert.match(stalePrint.text,/Check the claim again/)
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]},h.owner,409)
 await h.cmd('insurance.claim.scrub',{id:claim.id})
 assert.match((await h.send(printUrl,undefined,h.owner)).text,/data-fl="42-2"[^>]*>0430<\/span>/)
 await h.cmd('insurance.institutional.settings',{...institutionalInstructions,active:false})
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]},h.owner,409)
 await h.cmd('insurance.institutional.settings',institutionalInstructions)
 await h.cmd('insurance.claim.scrub',{id:claim.id})
 const longMemberId='SYNTHETIC-BALM-308-EXTENDED-MEMBER-IDENTIFIER'
 await h.cmd('insurance.policy.save',{...c.policyInput,id:c.policy.id,memberId:longMemberId})
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]},h.owner,409)
 assert.equal((await h.send(printUrl,undefined,biller.cookie)).status,409)
 await h.cmd('insurance.claim.scrub',{id:claim.id})
 const oversized=await h.send(printUrl,undefined,biller.cookie)
 assert.equal(oversized.status,200)
 assert.ok(oversized.text.includes('<li>Field 60a: '+longMemberId+'</li>'))
 assert.doesNotMatch(oversized.text,/data-fl="60a"/)
 await h.cmd('insurance.policy.save',{...c.policyInput,id:c.policy.id})
 await h.cmd('insurance.claim.scrub',{id:claim.id})
 const replacementPlan=await h.cmd('plan.send',c.planInput,c.priya.cookie)
 // The newer current plan is uncertified; batching and scrubbing refuse it.
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]},h.owner,409)
 assert.equal((await h.form('/plan/'+replacementPlan.token,{name:'Synthetic Physician',credentials:'MD',attest:'on'})).status,303)
 c.visitInput.planId=replacementPlan.id
 await h.cmd('insurance.institutional.visit',c.visitInput)
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]},h.owner,409)
 await h.cmd('insurance.claim.scrub',{id:claim.id})
 // A different visit on the same policy can still use its established professional flow.
 const secondVisit=await pastVisit(h,c.patient.id,c.priya,c.service.id,h.owner,4)
 await h.cmd('appointment.attend',{id:secondVisit})
 const secondNote=await h.cmd('note.write',{clientId:c.patient.id,appointmentId:secondVisit,body:'Synthetic second signed visit',charges:[{code:'97110',minutes:23},{code:'97140',minutes:15}]},c.priya.cookie)
 await h.cmd('note.sign',{id:secondNote.id,revision:1,signature:'Priya Shah',attest:true},c.priya.cookie)
 await h.cmd('pay.codes.save',{appointmentId:secondVisit,icd10:'M25.561'})
 const secondInvoice=await h.cmd('invoice.prepare',{appointmentId:secondVisit});await h.cmd('invoice.approve',{id:secondInvoice.id})
 const professional=await h.cmd('insurance.claim.prepare',{appointmentId:secondVisit,policyId:c.policy.id})
 assert.equal((await h.send('/api/balm/insurance/ub-04/'+professional.id,undefined,biller.cookie)).status,404)
 await h.cmd('insurance.institutional.visit',{...c.visitInput,appointmentId:secondVisit,occurrences:[{code:'29',date:await visitDate(h,secondVisit)}]})
 await h.cmd('insurance.claim.prepare',{appointmentId:secondVisit,policyId:c.policy.id,claimFormat:'837I'},h.owner,409)
 await h.cmd('insurance.claim.correct',{id:professional.id,claimFormat:'837I'},h.owner,409)
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id,professional.id]},h.owner,409)
 await h.cmd('insurance.claim.scrub',{id:claim.id})
 const beforeExport=(await c.file()).billing.ledger,outboundCount=h.outboundRequests.length
 const races=await Promise.all([1,2].map(()=>h.send('/api/balm/command',{name:'insurance.batch.prepare',input:{claimIds:[claim.id]}},biller.cookie)))
 assert.deepEqual(races.map(r=>r.status).sort(),[200,409])
 const batch=races.find(r=>r.status===200).value.result
 await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]},biller.cookie,409)
 const url='/api/balm/insurance/837I/'+batch.id
 for(const cookie of ['',c.priya.cookie])assert.ok([401,403].includes((await h.send(url,undefined,cookie)).status))
 assert.equal((await h.send('/api/balm/insurance/837P/'+batch.id,undefined,biller.cookie)).status,404)
 const downloaded=await h.send(url,undefined,biller.cookie);assert.equal(downloaded.status,200);assert.match(downloaded.headers.get('content-disposition'),/\.837i\.x12/)
 assert.equal(inspectInstitutionalFile(downloaded.text,c,claim.id),batch.sha256)
 assert.equal((await h.send(url,undefined,biller.cookie)).text,downloaded.text,'repeated downloads preserve the stored envelope and bytes')
 assert.equal((await h.cmd('insurance.batch.submit',{id:batch.id},h.owner,409)).code,'institutional_submission_not_configured_no_claim_sent')
 assert.equal(h.outboundRequests.length,outboundCount,'preparation and export call no provider')
 assert.deepEqual((await c.file()).billing.ledger,beforeExport,'export and refused submission make no monetary change')
 assert.equal(beforeExport.paymentsCents,originalLedger.paymentsCents)
 assert.ok((await h.state()).dailyClose.claims.some(q=>q.id===claim.id&&q.kind==='unsent_claim'&&/Institutional claim exported; not sent/.test(q.label)))
 const ui=await h.send('/app/insurance',undefined,h.owner);assert.match(ui.text,/Download 837I claim file/);assert.match(ui.text,/Institutional test export/)
 const file=await c.file();assert.equal(file.insurance.claims.find(q=>q.id===claim.id).status,'exported');assert.ok(file.audit.some(a=>a.action==='insurance.837_exported'))
 await h.cmd('staff.save',{id:biller.id,name:'InstitutionalBiller',email:(await h.state()).staff.find(s=>s.id===biller.id).email,role:'biller',active:false})
 assert.equal((await h.send(url,undefined,biller.cookie)).status,403)
 assert.equal((await h.send(printUrl,undefined,biller.cookie)).status,403)
 await h.cmd('insurance.batch.prepare',{claimIds:[professional.id]},biller.cookie,403)
 const key=await h.cmd('agent.create',{label:'Synthetic institutional preparation'})
 assert.equal((await h.send('/api/balm/agent/command',{name:'insurance.claim.prepare',input:c.input},'',{authorization:'Bearer '+key.token})).status,403)
 // Later owner-recorded instructions do not rewrite an existing original.
 await h.cmd('insurance.institutional.settings',{...institutionalInstructions,active:false})
 assert.equal((await h.send(url,undefined,h.owner)).text,downloaded.text)
 const beforeReprint=await currentClaim()
 assert.equal(beforeReprint.status,'exported')
 assert.equal((await h.send(printUrl,undefined,h.owner)).text,printed.text)
 assert.deepEqual(await currentClaim(),beforeReprint,'reprinting leaves the exported claim unchanged')
 if(process.env.BALM_UI_SCREENSHOTS){
  const {viewportProof}=await import('./viewport-proof.mjs')
  await viewportProof(h,[{name:'INS-011-settings',path:'/app/clinic',cookie:h.owner,selector:'#rehab-agency',openSelector:'#institutional-settings > summary'},
  {name:'INS-011-visit-facts',path:'/app/clients/'+c.patient.id,cookie:h.owner,selector:'#institutional-visit',openSelector:'#institutional-visit > summary'},
  {name:'INS-011-UB-04',path:clientPath,cookie:h.owner,selector:'#claim-'+claim.id,interact:async({page,width})=>{
   if(width!==1440)return
   const link=page.getByRole('link',{name:'Print UB-04 overlay'})
   const [preview]=await Promise.all([page.waitForEvent('popup'),link.click()])
   await preview.waitForLoadState()
   assert.equal(new URL(preview.url()).pathname,printUrl)
   await preview.emulateMedia({media:'print'})
   assert.equal(await preview.locator('.instructions').isVisible(),false)
   // Entry cell boundaries in points measured on the CMS-1450 PRA reference form.
   const cells={
    '31a-date':[61,149.5,106.5,161],'31b-date':[61,160.5,106.5,172],
    '35a-from':[319,149.5,364,161],'35a-through':[364,149.5,410,161],
    '42-1':[41,236,72,247],'45-1':[329,236,375,247],
    '47-1-dollars':[426,236,474,247],'47-1-cents':[474,236,491,247],
    '42-3':[41,257,72,268],'47-3-dollars':[426,257,474,268],
    '59a':[209,536.5,228.5,548],
   }
   for(const [field,[left,top,right,bottom]] of Object.entries(cells)){
    const box=await preview.locator(`[data-fl="${field}"]`).evaluate(el=>{
     const range=document.createRange()
     range.selectNodeContents(el)
     const box=range.getBoundingClientRect()
     return [box.left,box.top,box.right,box.bottom].map(px=>px*72/96)
    })
    assert.ok(box[0]>=left&&box[1]>=top&&box[2]<=right&&box[3]<=bottom,`printed text for ${field} fits its CMS-1450 cell: ${box}`)
   }
   const pdf=await preview.pdf({preferCSSPageSize:true,path:process.env.BALM_UI_SCREENSHOTS+'/INS-011-UB-04.pdf'})
   assert.match(pdf.toString('latin1'),/\/MediaBox\s*\[0 0 612 792\]/)
   assert.equal([...pdf.toString('latin1').matchAll(/\/Type\s*\/Page\b/g)].length,1)
   await preview.close()
  }},
  {name:'INS-011-claim-download',path:'/app/insurance',cookie:h.owner,selector:'#batches',interact:async({page,width})=>{if(width===1440){const link=page.getByRole('link',{name:'Download 837I claim file'});assert.equal(await link.getAttribute('href'),url);const download=await page.request.get(h.origin+url);assert.equal(await download.text(),downloaded.text)}}}])
 }
 const deposit=await h.cmd('insurance.payer_batch.prepare',{payerId:c.payer.id,reference:'synthetic-balm-322 paper payment',depositOn:c.serviceDate,amountCents:9500})
 await h.cmd('insurance.payer_line.add',{batchId:deposit.id,kind:'payment',claimId:claim.id,billedCents:9500,allowedCents:9500,paidCents:9500,adjustments:[],adjudication:'paid',payerControl:'synthetic-balm-323',reason:'Synthetic paper EOB'})
 await h.cmd('insurance.payer_eob.attach',{batchId:deposit.id,attachment:'data:application/pdf;base64,'+payerEobPdf.toString('base64'),attachmentName:'synthetic-balm-324.pdf',attest:true})
 await h.cmd('insurance.payer_batch.close',{id:deposit.id,attest:true})
 const paid=await currentClaim()
 assert.equal(paid.status,'paid')
 assert.ok((await clientPage(h.owner)).includes(printLink))
 assert.equal((await h.send(printUrl,undefined,h.owner)).text,printed.text)
 assert.deepEqual(await currentClaim(),paid,'a paid claim can be reprinted without changing adjudication')
 return {...c,claim,batch,body:downloaded.text,url}
}


export async function exportedInstitutionalFixture(h){
 const c=await institutionalFixture(h)
 await h.cmd('insurance.institutional.settings',institutionalInstructions)
 await h.cmd('insurance.institutional.visit',c.visitInput)
 const claim=await h.cmd('insurance.claim.prepare',c.input);assert.equal(claim.status,'ready')
 const batch=await h.cmd('insurance.batch.prepare',{claimIds:[claim.id]})
 const url='/api/balm/insurance/837I/'+batch.id,downloaded=await h.send(url,undefined,h.owner)
 assert.equal(downloaded.status,200);assert.equal(inspectInstitutionalFile(downloaded.text,c,claim.id),batch.sha256)
 return {...c,claim,batch,url,body:downloaded.text}
}
