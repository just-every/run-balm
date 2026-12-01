import assert from 'node:assert/strict'
import {clinic} from './clinic.mjs'

export const eligibilityPolicy=(clientId,payerId,memberId,extra={})=>({clientId,payerId,memberId,relationship:'18',patientSex:'F',address:'200 Oak St',city:'Austin',state:'TX',postalCode:'78701',startsOn:'2020-01-01',endsOn:'2099-12-31',...extra})
export async function eligibilityCohortFixture(h) {
 await h.finishSetup()
 const {service,practitioners:[priya]}=await clinic(h)
 await h.cmd('settings.save',{clinicName:'Synthetic Therapy',timeZone:'America/New_York',taxId:'12-3456789',address:'100 Main St'})
 await h.cmd('insurance.settings.save',{billingNpi:'1234567893',taxId:'123456789',address:'100 Main St',city:'Austin',state:'TX',postalCode:'78701',senderId:'BALMTEST',contactName:'Synthetic Clinic',contactPhone:'5125550100'})
 const payer=await h.cmd('insurance.payer.save',{name:'Synthetic Health',payerId:'60054',receiverId:'SYNTHETIC',unitMethod:'cms'})
 const patients=[],policies=[],visits=[]
 for(let i=0;i<4;i++) {
  const patient=await h.cmd('client.save',{firstName:'Synthetic',lastName:'Cohort '+i,dateOfBirth:'1988-04-02'})
  patients.push(patient)
  const input=eligibilityPolicy(patient.id,payer.id,'synthetic-balm-'+(301+i),{planName:'Recorded original plan'})
  const policy=await h.cmd('insurance.policy.save',input);policies.push({...policy,input})
  if(i<3)visits.push(await h.cmd('appointment.book',{clientId:patient.id,practitionerId:priya.id,serviceId:service.id,date:'2030-03-11',time:`${String(9+i).padStart(2,'0')}:00`}))
 }
 // Two visits under one policy still produce one inquiry for that civil date.
 visits.push(await h.cmd('appointment.book',{clientId:patients[0].id,practitionerId:priya.id,serviceId:service.id,date:'2030-03-11',time:'12:00'}))
 return {service,priya,payer,patients,policies,visits}
}
export async function cohortAnswer(h,requestId,member,code='1',extra=[]) {
 const exported=await h.send('/api/balm/insurance/270/'+requestId,undefined,h.owner)
 assert.equal(exported.status,200,exported.text)
 const trace=exported.text.match(/TRN\*1\*([^*~]+)/)[1]
 const segments=['ST*271*0001*005010X279A1',`TRN*2*${trace}*BALMTEST`,'NM1*PR*2*SYNTHETIC HEALTH*****PI*60054',`NM1*IL*1*COHORT*SYNTHETIC****MI*${member.toUpperCase()}`,`EB*${code}*IND*30`,...extra]
 return segments.join('~')+`~SE*${segments.length+1}*0001~`
}
export async function scheduledEligibilityJourney(h) {
 const c=await eligibilityCohortFixture(h)
 const book=(index,date,time)=>h.cmd('appointment.book',{clientId:c.patients[index].id,practitionerId:c.priya.id,serviceId:c.service.id,date,time})
 // Keep a visit on the holiday to prove the scheduler skips the date itself.
 await book(3,'2030-04-01','09:00')
 await h.cmd('holiday.save',{date:'2030-04-01',name:'Synthetic recorded holiday'})
 await book(0,'2030-04-02','09:00')
 const evening=await book(0,'2030-04-02','23:00')
 assert.equal(evening.startAt,'2030-04-03T03:00:00.000Z')
 const canceled=await book(1,'2030-04-02','10:00')
 await h.cmd('appointment.cancel',{id:canceled.appointmentId,reason:'Synthetic cancellation',confirm:'on'})
 const ended=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[0].id,c.payer.id,'synthetic-balm-322',{endsOn:'2030-04-01',priority:2}))
 const future=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[3].id,c.payer.id,'synthetic-balm-323',{startsOn:'2030-04-03',priority:2}))
 const boundary=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[2].id,c.payer.id,'synthetic-balm-324',{startsOn:'2030-04-02',endsOn:'2030-04-02',priority:2}))
 const cohorts=async()=> (await h.state()).insurance.eligibilityCohorts.batches
 assert.deepEqual(await cohorts(),[])
 assert.equal((await h.state()).insurance.adapter.available,true,'the clearinghouse adapter is configured')

 const worker=await h.mf.getWorker()
 const tick=async utc=>{
  const result=await worker.scheduled({scheduledTime:Date.parse(utc),cron:'* * * * *'})
  assert.equal(result.outcome,'ok')
 }
 const policyIds=batch=>new Set(batch.items.map(item=>item.policy_id))
 const friday='2030-03-30T02:00:00Z' // Friday 10 p.m. in New York.
 await Promise.all([tick(friday),tick(friday)])
 let batches=await cohorts()
 assert.equal(batches.length,1)
 const fridayBatch=batches[0]
 assert.equal(fridayBatch.source,'scheduled')
 assert.equal(fridayBatch.as_of_date,'2030-03-29')
 assert.equal(fridayBatch.service_date,'2030-04-02')
 assert.deepEqual(policyIds(fridayBatch),new Set([c.policies[0].id,ended.id]))
 const scheduled=fridayBatch.items.find(item=>item.policy_id===c.policies[0].id)

 // A booking added during the holiday joins the same queue, even after midnight UTC.
 await book(2,'2030-04-02','11:00')
 await tick('2030-04-02T03:59:00Z')
 batches=await cohorts()
 assert.equal(batches.length,1,'no monthly queue while the clinic is still on the holiday')
 assert.equal(batches[0].id,fridayBatch.id)
 assert.deepEqual(policyIds(batches[0]),new Set([c.policies[0].id,c.policies[2].id,ended.id,boundary.id]))

 const firstBusinessDay='2030-04-02T04:00:00Z'
 await tick(firstBusinessDay)
 batches=await cohorts()
 assert.equal(batches.length,2)
 const monthly=batches.find(batch=>batch.kind==='monthly')
 assert.equal(monthly.source,'scheduled')
 assert.equal(monthly.as_of_date,'2030-04-02')
 assert.equal(monthly.service_date,'2030-04-02')
 assert.deepEqual(policyIds(monthly),new Set([...c.policies.map(policy=>policy.id),boundary.id]))
 assert.ok(!monthly.items.some(item=>item.policy_id===future.id))
 assert.equal(monthly.items.find(item=>item.policy_id===c.policies[0].id).eligibility_id,scheduled.eligibility_id)
 assert.ok(batches.every(batch=>batch.items.every(item=>item.status==='prepared')))
 const insurance=await h.send('/app/insurance',undefined,h.owner)
 assert.equal(insurance.status,200)
 assert.match(insurance.text,/2030-04-02 · Next business day schedule · 4 policies · 4 pending review/)
 assert.match(insurance.text,/2030-04-02 · Monthly active policies · 5 policies · 5 pending review/)
 assert.match(insurance.text,/SYNTHETIC-BALM-304 · <span class="status honey">Pending review<\/span>/)
 await tick('2030-04-02T04:01:00Z')
 assert.deepEqual(await cohorts(),batches,'repeated ticks preserve both cohorts and every request identity')
 const file=await h.send('/api/balm/clients/'+c.patients[0].id,undefined,h.owner)
 assert.equal(file.status,200)
 assert.equal(file.value.insurance.eligibility.filter(row=>row.policy_id===c.policies[0].id&&row.service_date==='2030-04-02').length,1)

 const dependentInput={firstName:'Synthetic',lastName:'Dependent review'}
 const dependent=await h.cmd('client.save',dependentInput)
 const dependentPolicy=await h.cmd('insurance.policy.save',eligibilityPolicy(dependent.id,c.payer.id,'synthetic-balm-326',{
  relationship:'19',subscriberFirst:'Synthetic',subscriberLast:'Parent',subscriberDob:'1975-01-01',subscriberSex:'F',
 }))
 await h.cmd('appointment.book',{clientId:dependent.id,practitionerId:c.priya.id,serviceId:c.service.id,date:'2030-04-03',time:'12:00'})
 await tick('2030-04-02T04:02:00Z')
 const dependentReviews=async()=> (await cohorts()).flatMap(b=>b.items.filter(i=>i.policy_id===dependentPolicy.id))
 const blocked=await dependentReviews()
 assert.deepEqual(blocked.map(i=>i.service_date).sort(),['2030-04-02','2030-04-03'])
 assert.ok(blocked.every(i=>i.status==='needs_birth_date'&&i.eligibility_id===null))
 await tick('2030-04-02T04:03:00Z')
 assert.deepEqual(await dependentReviews(),blocked,'blocked reviews persist without creating an inquiry or a duplicate')
 const blockedScreen=await h.send('/app/insurance',undefined,h.owner)
 assert.match(blockedScreen.text,/SYNTHETIC-BALM-326 · <span class="status[^"]*">Needs patient birth date<\/span>/)
 assert.doesNotMatch(blockedScreen.text,/\/insurance\/270\/(null|undefined)/)
 const blockerAudit=await h.db.prepare("SELECT COUNT(*) AS count FROM bm_audit WHERE action='insurance.eligibility_cohort_read' AND client_id=? AND subject_id=?").bind(dependent.id,dependentPolicy.id).first()
 assert.ok(blockerAudit.count>=2,'each blocked review is audited on read')
 const biller=await h.staff('ScheduledBiller','biller')
 assert.equal((await h.state(biller.cookie)).insurance.eligibilityCohorts,null)
 assert.doesNotMatch((await h.send('/app/insurance',undefined,biller.cookie)).text,/Needs patient birth date/)

 await h.cmd('client.save',{...dependentInput,id:dependent.id,dateOfBirth:'2015-03-04'})
 await Promise.all([tick('2030-04-02T04:04:00Z'),tick('2030-04-02T04:04:00Z')])
 const repaired=await dependentReviews()
 assert.deepEqual(repaired.map(i=>i.batch_id).sort(),blocked.map(i=>i.batch_id).sort())
 assert.ok(repaired.every(i=>i.status==='prepared'&&i.eligibility_id))
 await tick('2030-04-02T04:05:00Z')
 assert.deepEqual(await dependentReviews(),repaired,'completing blocked reviews leaves exactly one inquiry per service date')
 const inquiry=await h.send('/api/balm/insurance/270/'+repaired[0].eligibility_id,undefined,h.owner)
 assert.equal(inquiry.status,200)
 assert.match(inquiry.text,/DMG\*D8\*20150304\*F~/)
 assert.ok(!h.outboundRequests.some(request=>request.origin==='https://clearinghouse.clinic.example'),'queued coverage reviews make no clearinghouse request')
}
export async function eligibilityCohortJourney(h) {
 const c=await eligibilityCohortFixture(h),input={kind:'next_business_day',asOfDate:'2030-03-08'}
 await h.cmd('appointment.book',{clientId:c.patients[3].id,practitionerId:c.priya.id,serviceId:c.service.id,date:'2030-03-10',time:'23:00'})
 const localNight=await h.cmd('appointment.book',{clientId:c.patients[0].id,practitionerId:c.priya.id,serviceId:c.service.id,date:'2030-03-11',time:'23:00'})
 const localVisit=(await h.state()).appointments.find(a=>a.id===localNight.appointmentId)
 assert.equal(localVisit.start_at,'2030-03-12T03:00:00.000Z','DST clinic-local date includes a visit on the following UTC date')
 const preview=()=>h.cmd('insurance.eligibility.cohort.preview',input)
 let p=await preview()
 const nativePreview=await h.form('/app/action?name=insurance.eligibility.cohort.preview&returnTo=/app/insurance',input,h.owner)
 assert.equal(nativePreview.status,200,nativePreview.text)
 assert.match(nativePreview.text,/id="eligibility-cohort-preview"/)
 assert.match(nativePreview.text,/2030-03-11/)
 assert.equal(p.serviceDate,'2030-03-11');assert.equal(p.timeZone,'America/New_York')
 assert.equal(p.members.length,3);assert.equal(p.members.find(m=>m.policyId===c.policies[0].id).visits.length,3)
 const reception=await h.staff('CohortReception','reception'),biller=await h.staff('CohortBiller','biller')
 for(const cookie of [reception.cookie,biller.cookie,c.priya.cookie]) {
  await h.cmd('insurance.eligibility.cohort.preview',input,cookie,403)
  await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:p.digest},cookie,403)
  assert.equal((await h.state(cookie)).insurance.eligibilityCohorts,null)
 }
 const agent=await h.cmd('agent.create',{label:'Synthetic cohort assistant'})
 const refused=await h.send('/api/balm/command',{name:'insurance.eligibility.cohort.prepare',input:{...input,digest:p.digest}},'',{authorization:'Bearer '+agent.token})
 assert.ok([401,403].includes(refused.status))
 // Review becomes stale after a cancellation; no request may be created from it.
 await h.cmd('appointment.cancel',{id:c.visits[1].appointmentId,reason:'Synthetic change',confirm:'on'})
 await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:p.digest},h.owner,409)
 p=await preview();assert.equal(p.members.length,2)
 await h.cmd('appointment.move',{id:c.visits[2].appointmentId,date:'2030-03-12',time:'11:00'})
 await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:p.digest},h.owner,409)
 p=await preview();assert.deepEqual(p.members.map(m=>m.policyId),[c.policies[0].id])
 // Policy revision after review refuses before any preparation.
 await h.cmd('insurance.policy.save',{...c.policies[0].input,id:c.policies[0].id,groupNumber:'synthetic-balm-310'})
 await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:p.digest},h.owner,409)
 assert.equal((await h.send('/api/balm/clients/'+c.patients[0].id,undefined,h.owner)).value.insurance.eligibility.length,0)
 p=await preview()
 const attempts=await Promise.all([1,2].map(()=>h.send('/api/balm/command',{name:'insurance.eligibility.cohort.prepare',input:{...input,digest:p.digest}},h.owner)))
 assert.ok(attempts.every(r=>[200,409].includes(r.status)),JSON.stringify(attempts))
 const batch=attempts.find(r=>r.status===200).value.result
 let state=await h.state(),stored=state.insurance.eligibilityCohorts.batches.find(b=>b.id===batch.id)
 assert.equal(stored.items.length,1);assert.equal(stored.items[0].status,'prepared')
 const first=stored.items[0].eligibility_id
 assert.equal((await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:p.digest})).id,batch.id)
 // Holiday and month boundaries, including a monthly cohort with no visits.
 const beforeHoliday=await h.cmd('insurance.eligibility.cohort.preview',{kind:'monthly',asOfDate:'2030-04-20'})
 assert.equal(beforeHoliday.serviceDate,'2030-04-01')
 await h.cmd('holiday.save',{date:'2030-04-01',name:'Synthetic recorded holiday'})
 await h.cmd('insurance.eligibility.cohort.prepare',{kind:'monthly',asOfDate:'2030-04-20',digest:beforeHoliday.digest},h.owner,409)
 const next={kind:'next_business_day',asOfDate:'2030-03-29'},monthly={kind:'monthly',asOfDate:'2030-04-20'}
 for(const value of [next,monthly])assert.equal((await h.cmd('insurance.eligibility.cohort.preview',value)).serviceDate,'2030-04-02')
 const aprilFirst=await h.cmd('appointment.book',{clientId:c.patients[0].id,practitionerId:c.priya.id,serviceId:c.service.id,date:'2030-04-02',time:'09:00'})
 const aprilSecond=await h.cmd('appointment.book',{clientId:c.patients[1].id,practitionerId:c.priya.id,serviceId:c.service.id,date:'2030-04-02',time:'10:00'})
 const n=await h.cmd('insurance.eligibility.cohort.preview',next),nb=await h.cmd('insurance.eligibility.cohort.prepare',{...next,digest:n.digest})
 const m=await h.cmd('insurance.eligibility.cohort.preview',monthly)
 assert.equal(m.members.length,4)
 const expired=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[3].id,c.payer.id,'synthetic-balm-320',{startsOn:'2020-01-01',endsOn:'2030-03-31',priority:2}))
 const future=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[3].id,c.payer.id,'synthetic-balm-321',{startsOn:'2030-05-01',priority:3}))
 const freshMonth=await h.cmd('insurance.eligibility.cohort.preview',monthly)
 assert.ok(!freshMonth.members.some(p=>[expired.id,future.id].includes(p.policyId)))
 m.digest=freshMonth.digest
 const mb=await h.cmd('insurance.eligibility.cohort.prepare',{...monthly,digest:m.digest})
 assert.equal(mb.requests.find(r=>r.policyId===c.policies[0].id).id,nb.requests.find(r=>r.policyId===c.policies[0].id).id,'overlapping cohorts reuse the same policy and date inquiry')
 const december=await h.cmd('insurance.eligibility.cohort.preview',{kind:'next_business_day',asOfDate:'2027-12-31'})
 assert.equal(december.serviceDate,'2028-01-03')
 const stale=mb.requests.find(r=>r.policyId===c.policies[3].id)
 const staleAnswer=await cohortAnswer(h,stale.id,c.policies[3].input.memberId)
 await h.cmd('insurance.policy.save',{...c.policies[3].input,id:c.policies[3].id,planName:'Explicitly changed by owner'})
 await h.cmd('insurance.eligibility.import',{id:stale.id,x12:staleAnswer},h.owner,409)
 await h.cmd('insurance.eligibility.submit',{id:stale.id},h.owner,409)
 // Mismatched trace, member and payer refuse and preserve the prepared request.
 const answer=await cohortAnswer(h,first,c.policies[0].input.memberId,'6')
 for(const x12 of [answer.replace(/TRN\*2\*[^*]+/,'TRN*2*WRONG'),answer.replace('SYNTHETIC-BALM-301','WRONG'),answer.replace('PI*60054','PI*99999')])await h.cmd('insurance.eligibility.import',{id:first,x12},h.owner,400)
 assert.equal((await h.state()).insurance.eligibilityCohorts.batches.find(b=>b.id===batch.id).items[0].status,'exported')
 const imported=await h.cmd('insurance.eligibility.import',{id:first,x12:answer})
 assert.equal(imported.status,'inactive')
 assert.equal((await h.cmd('insurance.eligibility.import',{id:first,x12:answer})).duplicate,true)
 for(const [index,code,extras,status] of [[1,'R',[],'changed'],[2,'1',['EB*F*IND*AE***29***VS*0'],'exhausted']]) {
  const request=mb.requests.find(r=>r.policyId===c.policies[index].id)
  const x12=await cohortAnswer(h,request.id,c.policies[index].input.memberId,code,extras)
  assert.equal((await h.cmd('insurance.eligibility.import',{id:request.id,x12})).status,status)
 }
 state=await h.state()
 assert.deepEqual(new Set(state.dailyClose.eligibility.map(i=>i.id)),new Set([c.visits[0].appointmentId,c.visits[3].appointmentId,localNight.appointmentId,aprilFirst.appointmentId,aprilSecond.appointmentId,c.visits[2].appointmentId]))
 assert.ok(!state.dailyClose.eligibility.some(i=>i.id===c.visits[1].appointmentId),'cancelled visit has no coverage task')
 assert.deepEqual(state.dailyClose.eligibility.map(i=>i.kind).sort(),['eligibility_changed','eligibility_exhausted','eligibility_inactive','eligibility_inactive','eligibility_inactive','eligibility_inactive'].sort())
 for(const [index,expected] of [[0,'inactive'],[1,'changed'],[2,'exhausted']]) {
  const file=(await h.send('/api/balm/clients/'+c.patients[index].id,undefined,h.owner)).value
  const policy=file.insurance.policies.find(p=>p.id===c.policies[index].id)
  assert.equal(policy.plan_name,'Recorded original plan');assert.equal(policy.payer_id,c.payer.id);assert.equal(policy.eligibility_status,expected)
 }
 const calendar=await h.send('/app?date=2030-03-11',undefined,h.owner)
 assert.match(calendar.text,/Coverage inactive/)
 assert.ok(!h.outboundRequests.some(r=>r.origin.includes('clearinghouse')),'cohort preparation and fixture import make no clearinghouse request')
 // Scheduled policies must be checked even when recorded coverage has ended or has not started.
 const endedScheduled=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[0].id,c.payer.id,'synthetic-balm-341',{endsOn:'2030-03-10',priority:2}))
 const futureScheduled=await h.cmd('insurance.policy.save',eligibilityPolicy(c.patients[0].id,c.payer.id,'synthetic-balm-342',{startsOn:'2030-05-01',priority:3}))
 const scheduled=await preview(),scheduledPolicies=[endedScheduled.id,futureScheduled.id]
 for(const policyId of scheduledPolicies)assert.deepEqual(new Set(scheduled.members.find(m=>m.policyId===policyId)?.visits),new Set([c.visits[0].appointmentId,c.visits[3].appointmentId,localNight.appointmentId]),'next-day preview includes every scheduled policy regardless of recorded coverage dates')
 const preparedScheduled=await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:scheduled.digest})
 const preparedState=(await h.state()).insurance.eligibilityCohorts.batches.find(b=>b.id===preparedScheduled.id)
 for(const policyId of scheduledPolicies) {
  const request=preparedScheduled.requests.find(r=>r.policyId===policyId)
  assert.ok(request,'each scheduled policy gets a prepared inquiry')
  assert.equal(preparedState.items.find(i=>i.eligibility_id===request.id)?.status,'prepared')
  const exported=await h.send('/api/balm/insurance/270/'+request.id,undefined,h.owner)
  assert.equal(exported.status,200,exported.text)
  assert.match(exported.text,/DTP\*291\*D8\*20300311~/,'inquiry carries the scheduled visit date')
 }
 const activeMonth=await h.cmd('insurance.eligibility.cohort.preview',monthly)
 assert.ok(!activeMonth.members.some(m=>scheduledPolicies.includes(m.policyId)),'monthly preview still excludes ended and future policies')
 const preparedMonth=await h.cmd('insurance.eligibility.cohort.prepare',{...monthly,digest:activeMonth.digest})
 assert.ok(!preparedMonth.requests.some(r=>scheduledPolicies.includes(r.policyId)),'monthly preparation remains limited to active policies')
 if(process.env.BALM_UI_SCREENSHOTS) {
  const {viewportProof}=await import('./viewport-proof.mjs')
  const browserRequest=mb.requests.find(r=>r.policyId===c.policies[0].id).id
  const browserRow='cohort-request-'+mb.id+'-'+browserRequest
  const browserAnswer=await cohortAnswer(h,browserRequest,c.policies[0].input.memberId,'6')
  await viewportProof(h,[{name:'INS-002-cohorts',path:'/app/insurance',cookie:h.owner,selector:'#eligibility-cohort-preview',open:'Prepare a cohort',interact:async({page,width})=>{
    if(width!==1440)return
    const panel=page.locator('#eligibility-cohorts')
    await panel.locator('select[name=kind]').selectOption('monthly')
    await panel.getByLabel('Clinic date (monthly uses this month)').fill('2030-05-20')
    const [response]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('insurance.eligibility.cohort.preview')),panel.getByRole('button',{name:'Preview policies',exact:true}).click()])
    assert.equal(response.status(),200)
    assert.match(await page.locator('#eligibility-cohort-preview').innerText(),/2030-05-01/)
    const [prepared]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('insurance.eligibility.cohort.prepare')),page.getByRole('button',{name:'Prepare reviewed inquiries',exact:true}).click()])
    assert.equal(prepared.status(),303)
    await page.waitForLoadState('domcontentloaded')
    assert.match(await page.locator('#eligibility-cohorts').innerText(),/2030-05-01/)
    await page.getByText('Prepare a cohort',{exact:true}).click()
    const again=page.locator('#eligibility-cohorts')
    await again.locator('select[name=kind]').selectOption('monthly')
    await again.locator('input[name=asOfDate]').fill('2030-05-20')
    const [review]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('insurance.eligibility.cohort.preview')),again.getByRole('button',{name:'Preview policies',exact:true}).click()])
    assert.equal(review.status(),200)
    await page.locator('#eligibility-cohort-preview').waitFor()
   }},
   {name:'INS-002-results',path:'/app/insurance',cookie:h.owner,selector:'#eligibility-cohorts',openSelector:'#eligibility-cohort-'+mb.id+' > summary',interact:async({page,width})=>{
    if(width!==1440)return
    const request=page.locator('#'+browserRow)
    await request.getByLabel('Matched 271 response').setInputFiles({name:'synthetic-balm-340.271',mimeType:'text/plain',buffer:Buffer.from(browserAnswer)})
    const [imported]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('insurance.eligibility.import')),request.getByRole('button',{name:'Import eligibility response',exact:true}).click()])
    assert.equal(imported.status(),303)
    await page.waitForLoadState('domcontentloaded')
    const summary=page.locator('#eligibility-cohort-'+mb.id+' > summary')
    await summary.click()
    assert.match(await page.locator('#'+browserRow).innerText(),/inactive/)
   }},
   {name:'INS-002-calendar',path:'/app?date=2030-03-11',cookie:h.owner,selector:'.cal-wrap',tooltips:['Previous day','Next day']},
   {name:'INS-002-daily-close',path:'/app',cookie:h.owner,selector:'#daily-close'}])
 }
 const session=await h.signIn(h.auth.OWNER_EMAIL)
 const device=(await h.send('/auth/security',undefined,session,{accept:'application/json'})).value.currentSessionId
 const beforeRevoke=await h.cmd('insurance.eligibility.cohort.preview',monthly,session)
 const beforeCount=(await h.db.prepare('SELECT COUNT(*) AS n FROM bm_eligibility').first()).n
 assert.equal((await h.send('/auth/security/revoke',{sessionId:device},h.owner)).status,200)
 await h.cmd('insurance.eligibility.cohort.prepare',{...monthly,digest:beforeRevoke.digest},session,401)
 await h.cmd('insurance.eligibility.import',{id:first,x12:answer},session,401)
 assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM bm_eligibility').first()).n,beforeCount)
}

/** Shared custody fixture: real preparation, export and matching import doors. */
export async function recordedCohort(h,patientId,asOfDate='1990-01-01') {
 await h.cmd('insurance.settings.save',{billingNpi:'1234567893',taxId:'123456789',address:'100 Main St',city:'Austin',state:'TX',postalCode:'78701',senderId:'BALMTEST',contactName:'Synthetic Clinic',contactPhone:'5125550100'})
 const payer=await h.cmd('insurance.payer.save',{name:'Synthetic custody payer',payerId:'SYNTHETICCUSTODY',receiverId:'SYNTHETIC',unitMethod:'cms'})
 const policy=await h.cmd('insurance.policy.save',eligibilityPolicy(patientId,payer.id,'synthetic-balm-330',{startsOn:'1980-01-01'}))
 const input={kind:'monthly',asOfDate},preview=await h.cmd('insurance.eligibility.cohort.preview',input)
 const batch=await h.cmd('insurance.eligibility.cohort.prepare',{...input,digest:preview.digest})
 const request=batch.requests.find(r=>r.policyId===policy.id)
 const x12=(await cohortAnswer(h,request.id,'synthetic-balm-330','6')).replace('PI*60054','PI*SYNTHETICCUSTODY')
 await h.cmd('insurance.eligibility.import',{id:request.id,x12})
 return {batchId:batch.id,requestId:request.id,policyId:policy.id,x12}
}
