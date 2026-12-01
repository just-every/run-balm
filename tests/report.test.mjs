import { chartFixture } from './chart-template-journey.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {run} from './harness.mjs'
import {readFile} from 'node:fs/promises'
import {clinic,pastVisit,slots} from './clinic.mjs'
import {fakeProviders} from './fakes/stripe.mjs'
import {individual,nppesRegistry} from './fakes/nppes.mjs'
import {outcomeReportFixture,assertOutcomeReport} from './outcome-report-journey.mjs'

test('REPORT-003: twenty episode outcomes match independent counts, filters and CSV without incompatible pairs or unauthorized reads',()=>run(async h=>{
 const fixture=await outcomeReportFixture(h)
 await assertOutcomeReport(h,fixture)
}))

test('REPORT-003: signed 2026 Measure 182 rates and individual QPP JSON reconcile with qualifying visits',()=>run(async h=>{
  await h.finishSetup()
  const {service,practitioners:[priya,sam]}=await clinic(h,['Priya','Sam'])
  const reception=await h.staff('Reception','reception')
  const medicare=await h.cmd('insurance.payer.save',{name:'Synthetic Medicare',payerId:'SYNTH182',medicare:true,unitMethod:'cms'})
  const importVisits=async (person,patients,visits)=>{
    const bundle={provider:'cliniko',practitionerId:person.id,serviceId:service.id,dateFormat:'MDY',files:[
      {kind:'patients',name:'patients.csv',csv:'Patient ID,First Name,Last Name,Date of Birth\n'+patients.join('\n')+'\n'},
      {kind:'appointments',name:'appointments.csv',csv:'Source ID,Patient ID,Start At,End At,Status\n'+visits.map(([patient,start,status='attended'],i)=>
        [person.name+i,patient,start,new Date(Date.parse(start)+45*60_000).toISOString(),status].join(',')).join('\n')+'\n'},
    ]}
    const preview=await h.cmd('movein.preview',bundle)
    assert.equal(preview.canApply,true,JSON.stringify(preview.diagnostics))
    await h.cmd('movein.apply',{...bundle,fingerprint:preview.fingerprint,acceptanceReason:'Reviewed synthetic reporting encounters.'})
  }
  const encounters=[
    ['2026-01-03','G8542'],['2026-01-04','G8942'],['2026-01-05','G8540'],['2026-01-06','G9227'],
    ['2026-01-07','G8541'],['2026-01-08','G8543'],['2026-01-09',undefined],
  ]
  await importVisits(priya,[
    'py1,Synthetic,Measure patient,2008-01-02','py2,Synthetic,Self-pay patient,1980-01-01','py3,Synthetic,Unknown age,',
  ],[
    ['py1','2026-01-01T14:30:00Z'],['py1','2026-01-01T00:00:00Z'], // Same UTC date, different clinic-local ages.
    ...encounters.map(([date])=>['py2',date+'T00:00:00Z']),
    ['py3','2026-01-10T00:00:00Z'],['py2','2026-01-11T00:00:00Z'],['py2','2026-01-12T00:00:00Z','no show'],
    ['py2','2026-01-13T00:00:00Z'],['py2','2025-12-31T13:30:00Z'],
  ])
  await importVisits(sam,['sy1,Synthetic,Other patient,1980-01-01'],[['sy1','2026-01-14T00:00:00Z']])
  const hClinic=await h.state()
  const client=name=>hClinic.clients.find(c=>c.last_name===name)
  const birthday=client('Measure patient'),adult=client('Self-pay patient'),noBirthDate=client('Unknown age'),otherPatient=client('Other patient')
  await h.cmd('insurance.policy.save',{clientId:birthday.id,payerId:medicare.id,memberId:'synthetic-balm-182',relationship:'18',
    patientSex:'F',address:'100 synthetic-balm-182',city:'Austin',state:'TX',postalCode:'78701',startsOn:'2026-01-01'})
  const files=new Map(await Promise.all([birthday,adult,noBirthDate,otherPatient].map(async c=>
    [c.id,(await h.send('/api/balm/clients/'+c.id,undefined,h.owner)).value.appointments])))
  const appointment=(client,utc)=>files.get(client.id).find(a=>a.start_at.startsWith(utc)).id
  const onDate=(client,date)=>appointment(client,date+'T00:00:00')
  const write=(client,person,appointmentId,mips182,code='97161',status=200)=>h.cmd('note.write',{
    clientId:client.id,appointmentId,body:'Synthetic chart narrative for Measure 182',mips182,
    charges:[{code,minutes:code==='97110'?15:0}],
  },person.cookie,status)
  const sign=(note,person,status=200,revision=1)=>h.cmd('note.sign',{
    id:note.id,revision,signature:person.name,credentials:'PT',attest:true,
  },person.cookie,status)
  const quality=(cookie=h.owner)=>h.send('/app/quality',undefined,cookie)
  const exportPath=(person,year=2026)=>`/api/balm/reports/mips/qpp.json?year=${year}&practitionerId=${person.id}`
  const download=(person,cookie=h.owner,year=2026)=>h.send(exportPath(person,year),undefined,cookie)
  const cells=(page,name)=>{
    const row=page.text.match(new RegExp(`<th scope="row">${name}</th>([\\s\\S]*?)</tr>`))
    assert.ok(row,`Missing row for ${name}`)
    return [...row[1].matchAll(/<td>([^<]*)<\/td>/g)].slice(0,7).map(m=>m[1])
  }

  assert.match((await quality()).text,/No eligible signed visits/)
  assert.match((await h.send('/app',undefined,priya.cookie)).text,/href="\/app\/quality"/)
  const visit=appointment(birthday,'2026-01-01T14:30:00')
  const chartPath='/app/clients/'+birthday.id
  const compose=await h.send(chartPath+'?compose='+visit+'&template=',undefined,priya.cookie)
  assert.match(compose.text,/name="mips182"/)
  assert.match(compose.text,/value="G8539"/)
  await write(birthday,priya,visit,'G9999','97161',400)
  const timed=await write(birthday,priya,visit,'G8543')
  const edited=await h.form('/app/action?name=note.amend&returnTo='+encodeURIComponent(chartPath),{
    id:timed.id,revision:'1',body:'Synthetic chart narrative with a standardized assessment and timely care plan',
    charge_code_0:'97161',mips182:'G8539',
  },priya.cookie)
  assert.equal(edited.status,303)
  assert.match((await h.send(chartPath,undefined,priya.cookie)).text,/value="G8539" selected/)
  await sign(timed,priya,409)
  assert.match((await quality()).text,/No eligible signed visits/)
  // The patient turns 18 on the clinic-local date, though it is still Jan 1 UTC.
  const competing = await Promise.all([1,2].map(() => h.send('/api/balm/command',{
    name:'note.sign',input:{id:timed.id,revision:2,signature:priya.name,credentials:'PT',attest:true},
  },priya.cookie)))
  assert.deepEqual(competing.map(response=>response.status).sort(),[200,409])
  assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM bm_audit WHERE action='note.signed' AND subject_id=?").bind(timed.id).first()).n,1)
  await sign(timed,priya,409,2)
  await h.cmd('note.addendum',{id:timed.id,body:'Synthetic addendum leaves the signed result fixed'},priya.cookie)
  await sign(await write(birthday,priya,visit,'G8541'),priya) // Second eligible note for the same visit.

  // More visits for the same self-pay patient still count as separate encounters.
  const [[formDate,formCode],...remainingEncounters]=encounters
  const adultPath='/app/clients/'+adult.id
  const draft=await h.form('/app/action?name=note.write&returnTo='+encodeURIComponent(adultPath),{
    clientId:adult.id,appointmentId:onDate(adult,formDate),body:'Synthetic assessment with no functional deficits',
    charge_code_0:'97161',mips182:formCode,
  },priya.cookie)
  assert.equal(draft.status,303)
  const adultNotes=(await h.send('/api/balm/clients/'+adult.id,undefined,priya.cookie)).value.notes
  const draftNote=adultNotes.find(note=>note.appointmentId===onDate(adult,formDate))
  assert.equal(draftNote.revisions[0].documentation.mips182,formCode)
  assert.equal((await h.form('/app/action?name=note.sign&returnTo='+encodeURIComponent(adultPath),{
    id:draftNote.id,revision:'1',signature:priya.name,credentials:'PT',attest:'on',
  },priya.cookie)).status,303)
  for(const [date,code] of remainingEncounters) await sign(await write(adult,priya,onDate(adult,date),code),priya)
  await sign(await write(birthday,priya,onDate(birthday,'2026-01-01'),'G8542'),priya) // Under 18.
  await sign(await write(noBirthDate,priya,onDate(noBirthDate,'2026-01-10'),'G8542'),priya)
  await sign(await write(adult,priya,onDate(adult,'2026-01-11'),'G8542','97110'),priya) // Ineligible CPT.
  await sign(await write(adult,priya,onDate(adult,'2026-01-12'),'G8542'),priya) // No-show.
  await write(adult,priya,onDate(adult,'2026-01-13'),'G8542') // Never signed.
  await sign(await write(otherPatient,sam,onDate(otherPatient,'2026-01-14'),'G8540'),sam)

  await h.cmd('codes.cpt.import',{version:'Synthetic 2025 charge catalog',effectiveOn:'2025-01-01',licenseAcknowledged:true,
    licenseBasis:'synthetic-balm-182 fixture',mapping:{code:'Code',description:'Descriptor',timed:'Timed'},
    content:'Code\tDescriptor\tTimed\n97161\tSynthetic test-only descriptor\t0'})
  await sign(await write(adult,priya,appointment(adult,'2025-12-31T13:30:00'),'G8542'),priya)

  const own=await quality(priya.cookie), other=await quality(sam.cookie), clinicReport=await quality()
  for(const page of [own,other,clinicReport]) assert.equal(page.status,200)
  assert.deepEqual(cells(own,'Priya'),['8','3','2','2','1','60%','87.5%'])
  assert.deepEqual(cells(other,'Sam'),['1','0','0','1','0','—','100%'])
  assert.deepEqual(cells(clinicReport,'Priya'),cells(own,'Priya'))
  assert.deepEqual(cells(clinicReport,'Sam'),cells(other,'Sam'))
  assert.doesNotMatch(own.text,/<th scope="row">Sam|qpp\.json|Synthetic chart narrative|Measure patient/)
  assert.doesNotMatch(other.text,/<th scope="row">Priya|qpp\.json/)
  assert.equal((await quality(reception.cookie)).status,403)
  assert.equal((await download(priya,priya.cookie)).status,403)
  assert.equal((await download(priya,reception.cookie)).status,403)
  const agent=await h.cmd('agent.create',{label:'Quality report access test'})
  assert.equal((await h.send(exportPath(priya),undefined,'',{authorization:'Bearer '+agent.token})).status,401)
  assert.equal((await download(priya,h.owner,2025)).status,400)
  assert.equal((await download(priya)).status,409) // No NPI configured yet.
  assert.match(clinicReport.text,/Add the clinic TIN and clinician NPI in Clinic/)

  await h.cmd('staff.save',{id:priya.id,name:priya.name,email:priya.email,providerNumber:'1234567893'})
  const ready=await quality()
  assert.ok(ready.text.includes(exportPath(priya).replace('&','&amp;')))
  const file=await download(priya)
  assert.equal(file.status,200)
  assert.match(file.headers.get('content-type'),/^application\/json/)
  assert.equal(file.headers.get('cache-control'),'no-store')
  assert.equal(file.headers.get('content-disposition'),'attachment; filename="balm-mips-2026.json"')
  const through=new Date(Date.now()+10*3600_000).toISOString().slice(0,10)
  if (through<='2026-12-31') {
    assert.match(ready.text,/Download year-to-date JSON/)
    assert.match(ready.text,/CMS quality reporting uses the full calendar year/)
  }
  // CMS's submission resource and singlePerformanceRate value shape, checked offline.
  // https://cmsgov.github.io/qpp-submissions-docs/
  const qpp=JSON.parse(file.text)
  assert.deepEqual(qpp,{
    entityType:'individual',taxpayerIdentificationNumber:'123456789',nationalProviderIdentifier:'1234567893',performanceYear:2026,
    measurementSets:[{
      category:'quality',submissionMethod:'registry',programName:'mips',performanceStart:'2026-01-01',
      performanceEnd:through<'2026-12-31'?through:'2026-12-31',
      measurements:[{measureId:'182',value:{
        eligiblePopulation:8,performanceMet:3,performanceNotMet:2,eligiblePopulationException:2,eligiblePopulationExclusion:0,
        isEndToEndReported:false,
      }}],
    }],
  })
  const {eligiblePopulation,performanceMet,performanceNotMet,eligiblePopulationException}=qpp.measurementSets[0].measurements[0].value
  assert.equal(cells(own,'Priya')[5],100*performanceMet/(performanceMet+performanceNotMet)+'%')
  assert.equal(cells(own,'Priya')[6],100*(performanceMet+performanceNotMet+eligiblePopulationException)/eligiblePopulation+'%')
  assert.ok(!h.outboundRequests.some(request=>request.origin.endsWith('.cms.gov')))
}))

// Last month in Brisbane (UTC+10, no daylight saving), so the whole month is history.
const now=new Date(Date.now()+10*3600_000),first=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1))
const M=first.toISOString().slice(0,7),days=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate()
const d=n=>`${M}-${String(n).padStart(2,'0')}`,last=d(days)
const weekdays=n=>Array.from({length:days},(_,i)=>new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),i+1)).getUTCDay()).filter(w=>n.includes(w)).length
const firstWednesday=d(Array.from({length:7},(_,i)=>i+1).find(i=>new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),i)).getUTCDay()===3))
// A local 10:00 visit starts at 00:00Z; boundary visits sit an hour or less either side of local midnight.
const at=(date,minutes)=>{const s=`${date}T00:00:00Z`;return [s,new Date(Date.parse(s)+minutes*60_000).toISOString()]}
const utc=(iso,minutes)=>[iso,new Date(Date.parse(iso)+minutes*60_000).toISOString()]
const prevDay=new Date(first.getTime()-86400_000).toISOString().slice(0,10)
const csvRows=text=>text.trim().split('\r\n').map(line=>[...line.matchAll(/"((?:[^"]|"")*)"/g)].map(m=>m[1].replace(/""/g,'"')))

test('REPORT-001: a month of visits, plans, evaluations, utilization and payroll match a hand count, filter by practitioner and export as CSV',()=>run(async h=>{
 await h.finishSetup()
 const {service,practitioners:[priya,sam]}=await clinic(h,['Priya','Sam'])
 const followUp=await h.cmd('service.save',{name:'Follow-up visit',durationMinutes:30,priceCents:6500})
 await h.cmd('hours.save',{practitionerId:priya.id,hours:[1,2,3,4,5].map(weekday=>({weekday,start:'08:00',end:'16:00'}))})
 await h.cmd('hours.save',{practitionerId:sam.id,hours:[2,4].map(weekday=>({weekday,start:'09:00',end:'13:00'}))})
 await h.cmd('holiday.save',{date:firstWednesday,name:'Clinic closure'})
 const move=async(practitioner,serviceId,patients,visits)=>{
  const bundle={provider:'cliniko',practitionerId:practitioner.id,serviceId,dateFormat:'MDY',files:[
   {kind:'patients',name:'patients.csv',csv:'Patient ID,First Name,Last Name,Date of Birth\n'+patients.join('\n')+'\n'},
   {kind:'appointments',name:'appointments.csv',csv:'Source ID,Patient ID,Start At,End At,Status\n'+visits.map(([id,patient,[start,end],status])=>[id,patient,start,end,status].join(',')).join('\n')+'\n'}]}
  const preview=await h.cmd('movein.preview',bundle);assert.equal(preview.canApply,true,JSON.stringify(preview.diagnostics))
  await h.cmd('movein.apply',{...bundle,fingerprint:preview.fingerprint,acceptanceReason:'Reviewed last month of attendance for reporting.'})
 }
 await move(priya,service.id,['p1,Maya,Santos,1988-04-12','p2,Elliot,Reed,1975-11-24','p3,Ana,Cruz,1990-02-03'],[
  ['a1','p1',utc(prevDay+'T15:00:00Z',45),'attended'],// 01:00 local on the 1st: inside the month
  ['a2','p1',at(d(3),45),'attended'],['a3','p2',at(d(4),45),'attended'],['a4','p2',at(d(8),45),'attended'],['a5','p3',at(d(5),60),'attended'],
  ['a6','p1',at(d(10),45),'cancelled'],['a7','p2',at(d(11),45),'cancelled'],['a8','p3',at(d(12),45),'no_show'],
  ['a9','p1',utc(last+'T14:30:00Z',45),'attended'],// 00:30 local on the 1st of this month: outside
  ['a0','p2',utc(prevDay+'T13:30:00Z',45),'attended'],// 23:30 local the day before the month: outside
 ])
 await move(sam,followUp.id,['s1,Leo,Park,1982-07-19','s2,Ivy,Chen,1979-09-30'],[
  ['b1','s1',at(d(2),30),'attended'],['b2','s1',at(d(9),30),'attended'],['b3','s2',at(d(16),30),'no_show'],
 ])
 const state=await h.state(),client=name=>state.clients.find(c=>c.last_name===name)
 const visit=async(name,start)=>(await h.send('/api/balm/clients/'+client(name).id,undefined,h.owner)).value.appointments.find(a=>a.start_at.startsWith(start))
 const sections={subjective:'Knee pain after stairs.',objective:'Flexion 118 deg.',assessment:'Improving tolerance.',plan:'Progress step height.'}
 const sign=async(who,name,input)=>{const note=await h.cmd('note.write',input,who.cookie);await h.cmd('note.sign',{id:note.id,revision:1,signature:name,credentials:name==='Priya'?'PT':'OT',attest:true},who.cookie);return note}
 await sign(priya,'Priya',{clientId:client('Santos').id,appointmentId:(await visit('Santos',d(3))).id,template:'pt.evaluation',...chartFixture('evaluation'),sections:{...chartFixture('evaluation').sections,...sections,diagnosis:'M25.561',goals:'Walk stairs'}})
 await sign(priya,'Priya',{clientId:client('Reed').id,appointmentId:(await visit('Reed',d(4))).id,body:'Daily treatment; not an evaluation.'})
 await h.cmd('note.write',{clientId:client('Cruz').id,appointmentId:(await visit('Cruz',d(5))).id,template:'pt.evaluation',sections:{...sections,diagnosis:'M54.50',goals:'Lift safely'}},priya.cookie)// unsigned: not counted
 await sign(priya,'Priya',{clientId:client('Santos').id,appointmentId:(await visit('Santos',last)).id,template:'pt.evaluation',...chartFixture('evaluation'),sections:{...chartFixture('evaluation').sections,...sections,diagnosis:'M25.561',goals:'Walk stairs'}})// next month's visit: outside
 await sign(sam,'Sam',{clientId:client('Park').id,appointmentId:(await visit('Park',d(2))).id,template:'ot.evaluation',...chartFixture('evaluation','ot'),sections:{...chartFixture('evaluation','ot').sections,...sections,diagnosis:'M79.641',goals:'Grip a cup'}})
 const plan=(clientId,startDate,frequencyPerWeek,durationWeeks)=>h.cmd('plan.send',{clientId,diagnoses:'M25.561',shortTermGoals:'Walk',longTermGoals:'Community walking',frequencyPerWeek,durationWeeks,interventions:'Therapeutic exercise',startDate,physicianName:'Dr Anika Patel',physicianEmail:'physician@clinic.example',signature:'Priya',credentials:'PT',attest:true},priya.cookie)
 await plan(client('Santos').id,d(1),2,2)// 4 planned, a1+a2 attended, nothing booked: dropped off
 await plan(client('Reed').id,d(2),1,2)// 2 planned, a3+a4 attended: completed
 await plan(client('Cruz').id,d(5),3,4)// 12 planned, a5 attended, next visit booked below: in progress
 const next=new Date(Date.parse((await slots(h,service.id,priya.id))[0])+10*3600_000).toISOString()
 await h.cmd('appointment.book',{clientId:client('Cruz').id,practitionerId:priya.id,serviceId:service.id,date:next.slice(0,10),time:next.slice(11,16)})

 // Hand count.
 const priyaAvailable=480*(weekdays([1,2,3,4,5])-1),samAvailable=240*weekdays([2,4]),rate=(a,b)=>Math.round(a/b*1000)/10
 const report=(await h.send(`/api/balm/reports?from=${d(1)}&to=${last}`,undefined,h.owner)).value
 const row=(kind,who)=>report[kind].rows.find(r=>r.practitionerId===who.id)
 assert.deepEqual([report.from,report.to,report.timeZone],[d(1),last,'Australia/Brisbane'])
 assert.deepEqual(row('visits',priya),{practitionerId:priya.id,practitioner:'Priya',scheduled:8,booked:0,arrived:5,cancelled:2,noShows:1,noShowRate:16.7})
 assert.deepEqual(row('visits',sam),{practitionerId:sam.id,practitioner:'Sam',scheduled:3,booked:0,arrived:2,cancelled:0,noShows:1,noShowRate:33.3})
 assert.deepEqual(report.visits.total,{scheduled:11,booked:0,arrived:7,cancelled:2,noShows:2,noShowRate:22.2})
 assert.deepEqual(row('plans',priya),{practitionerId:priya.id,practitioner:'Priya',plans:3,completed:1,inProgress:1,droppedOff:1,attendedVisits:5,plannedVisits:18,visitsPerPlan:1.7,dropOffRate:33.3})
 assert.deepEqual(row('plans',sam),{practitionerId:sam.id,practitioner:'Sam',plans:0,completed:0,inProgress:0,droppedOff:0,attendedVisits:0,plannedVisits:0,visitsPerPlan:null,dropOffRate:null})
 assert.deepEqual([row('evaluations',priya).pt,row('evaluations',priya).total,row('evaluations',sam).ot,report.evaluations.total.total],[1,1,1,2])
 assert.deepEqual(row('utilization',priya),{practitionerId:priya.id,practitioner:'Priya',availableMinutes:priyaAvailable,bookedMinutes:285,attendedMinutes:240,utilization:rate(285,priyaAvailable),productivity:rate(240,priyaAvailable)})
 assert.deepEqual(row('utilization',sam),{practitionerId:sam.id,practitioner:'Sam',availableMinutes:samAvailable,bookedMinutes:90,attendedMinutes:60,utilization:rate(90,samAvailable),productivity:rate(60,samAvailable)})
 assert.deepEqual(report.payroll.rows.map(r=>[r.practitioner,r.service,r.attendedVisits,r.attendedMinutes]),[['Priya','Initial consultation',5,240],['Sam','Follow-up visit',2,60]])
 assert.equal(report.referrals.total.received,0,'no referrals were recorded in this month')
 assert.ok(!JSON.stringify(report).match(/Santos|Reed|Cruz|Park|Chen|Knee pain/),'aggregates never name patients or carry note text')

 // Practitioner filter.
 const only=(await h.send(`/api/balm/reports?from=${d(1)}&to=${last}&practitionerId=${sam.id}`,undefined,h.owner)).value
 assert.deepEqual(only.visits.rows.map(r=>r.practitionerId),[sam.id]);assert.equal(only.visits.total.scheduled,3);assert.equal(only.payroll.rows.length,1);assert.equal(only.evaluations.total.total,1)
 assert.equal((await h.send(`/api/balm/reports?from=${last}&to=${d(1)}`,undefined,h.owner)).status,400)

 // Export every report and reopen it.
 const expected={visits:['8','0','5','2','1','16.7'],plans:['3','1','1','1','5','18','1.7','33.3'],evaluations:['1','0','0','1'],utilization:[String(priyaAvailable),'285','240',String(rate(285,priyaAvailable)),String(rate(240,priyaAvailable))],payroll:['Initial consultation','5','240']}
 for(const kind of Object.keys(expected)){
  const file=await h.send(`/api/balm/reports/${kind}.csv?from=${d(1)}&to=${last}`,undefined,h.owner)
  assert.equal(file.status,200);assert.match(file.headers.get('content-type'),/^text\/csv/);assert.match(file.headers.get('content-disposition'),new RegExp(`attachment; filename="balm-${kind}-${d(1)}-${last}.csv"`))
  const table=csvRows(file.text)
  assert.equal(table.length,4,kind+': header, two practitioners and the total');assert.deepEqual(table[1],['Priya',...expected[kind]]);assert.equal(table[3][0],'All practitioners')
 }

 // The owner's page carries the same filters into every download.
 const page=await h.send(`/app/reports?from=${d(1)}&to=${last}&practitionerId=${sam.id}`,undefined,h.owner)
 assert.equal(page.status,200)
 for(const kind of Object.keys(expected))assert.ok(page.text.includes(`id="report-${kind}"`)&&page.text.includes(`/api/balm/reports/${kind}.csv?from=${d(1)}&amp;to=${last}&amp;practitionerId=${sam.id}`),kind)

 // Only the owner sees reports.
 const reception=await h.staff('Rosa','reception'),key=await h.cmd('agent.create',{label:'Reports assistant'})
 for(const cookie of [reception.cookie,sam.cookie]){assert.equal((await h.send('/api/balm/reports',undefined,cookie)).status,403);assert.equal((await h.send('/api/balm/reports/visits.csv',undefined,cookie)).status,403);assert.equal((await h.send('/app/reports',undefined,cookie)).status,403)}
 assert.equal((await h.send('/api/balm/reports',undefined,'',{authorization:'Bearer '+key.token})).status,401,'agent keys are not a credential for reports')
}))

test('REPORT-002: charges, payments, adjustments, A/R aging by payer and patient, collections per visit, days in A/R and deposits match the ledger and export as CSV',()=>{
 const stripe=fakeProviders()
 return run(async h=>{
  await h.finishSetup()
  const {service,practitioners:[priya]}=await clinic(h)
  await h.cmd('staff.save',{id:priya.id,name:'Priya Shah',email:priya.email,role:'practitioner',credentials:'PT',active:true})
  await h.cmd('pay.npi.save',{staffId:priya.id,npi:'1234567893'})
  await h.cmd('insurance.settings.save',{billingNpi:'1234567893',taxId:'123456789',address:'100 Main St',city:'Austin',state:'TX',postalCode:'78701',senderId:'BALMTEST',contactName:'Jordan Clinic',contactPhone:'5125550100'})
  const payer=await h.cmd('insurance.payer.save',{name:'Aetna',payerId:'60054',receiverId:'AETNA',unitMethod:'cms',fees:[{code:'97110',cents:3500},{code:'97140',cents:2500}]})
  await h.cmd('insurance.enrollment.save',{payerId:payer.id,practitionerId:priya.id,taxonomy:'225100000X',active:true})
  const year=new Date().getUTCFullYear(),coverage={startsOn:`${year-1}-01-01`,endsOn:`${year+1}-12-31`}
  const maya=await h.cmd('client.save',{firstName:'Maya',lastName:'Lee',dateOfBirth:'1988-04-02'})
  const policy=await h.cmd('insurance.policy.save',{clientId:maya.id,payerId:payer.id,memberId:'MEMBER123',relationship:'18',patientSex:'F',address:'200 Oak St',city:'Austin',state:'TX',postalCode:'78701',...coverage})
  const insuredVisit=async hoursAgo=>{
   const appointmentId=await pastVisit(h,maya.id,priya,service.id,h.owner,hoursAgo);await h.cmd('appointment.attend',{id:appointmentId})
   const note=await h.cmd('note.write',{clientId:maya.id,appointmentId,body:'Synthetic therapy visit.',charges:[{code:'97110',minutes:23},{code:'97140',minutes:15}]},priya.cookie)
   await h.cmd('note.sign',{id:note.id,revision:1,signature:'Priya Shah',attest:true},priya.cookie);await h.cmd('pay.codes.save',{appointmentId,icd10:'M25.561'})
   const invoice=await h.cmd('invoice.prepare',{appointmentId});await h.cmd('invoice.approve',{id:invoice.id})
   return {appointmentId,invoice,claim:await h.cmd('insurance.claim.prepare',{appointmentId,policyId:policy.id})}
  }
  // Billed, sent and paid by ERA: $95 charge, $60 paid, $20 CO-45, $15 patient share then paid by card.
  const paid=await insuredVisit(2)
  const batch=await h.cmd('insurance.batch.prepare',{claimIds:[paid.claim.id]});await h.cmd('insurance.batch.submit',{id:batch.id})
  const fixture=async name=>(await readFile(`tests/fixtures/insurance/${name}`,'utf8')).replaceAll('{{CLAIM}}',paid.claim.id)
  await h.cmd('insurance.acknowledgment.import',{payerId:payer.id,x12:await fixture('277CA.x12')})
  await h.cmd('insurance.remittance.import',{payerId:payer.id,x12:await fixture('835-paid.x12')})
  await h.cmd('pay.stripe.connect',{secretKey:'sk_test_'+'a'.repeat(24)})
  const link=await h.cmd('pay.link.create',{clientId:maya.id,purpose:'card',delivery:'shown'}),cardPath=new URL(link.url).pathname
  const session=(await h.form(cardPath+'?do=card',{consent:'on'})).location.split('/').pop();stripe.complete(session)
  assert.equal((await h.send(cardPath+'?setup='+session)).status,200)
  await h.cmd('pay.invoice.charge',{invoiceId:paid.invoice.id})
  // Billed and still at the payer: $95 owed by Aetna.
  await insuredVisit(4)
  // Self-pay, served 45 days ago, $20 paid at the desk: $75 owed by the patient.
  const now=new Date(Date.now()+10*3600_000),today=now.toISOString().slice(0,10),shift=n=>new Date(Date.parse(today)+n*86400_000).toISOString().slice(0,10)
  const bundle={provider:'cliniko',practitionerId:priya.id,serviceId:service.id,dateFormat:'MDY',files:[
   {kind:'patients',name:'patients.csv',csv:'Patient ID,First Name,Last Name,Date of Birth\nn1,Noah,Kim,1979-03-04\n'},
   {kind:'appointments',name:'appointments.csv',csv:`Source ID,Patient ID,Start At,End At,Status\nv1,n1,${shift(-45)}T00:00:00Z,${shift(-45)}T00:45:00Z,attended\n`}]}
  const preview=await h.cmd('movein.preview',bundle);await h.cmd('movein.apply',{...bundle,fingerprint:preview.fingerprint,acceptanceReason:'Reviewed the self-pay history.'})
  const noah=(await h.state()).clients.find(c=>c.last_name==='Kim'),noahFile=async()=>(await h.send('/api/balm/clients/'+noah.id,undefined,h.owner)).value
  const selfPay=await h.cmd('invoice.prepare',{appointmentId:(await noahFile()).appointments[0].id});await h.cmd('invoice.approve',{id:selfPay.id})
  await h.cmd('payment.record',{invoiceId:selfPay.id,amountCents:2000,reference:'CHECK-1001'})

  // Hand count over the last 60 clinic days.
  const query=`from=${shift(-59)}&to=${today}`,report=(await h.send('/api/balm/reports/financial?'+query,undefined,h.owner)).value
  assert.deepEqual(report.summary,{chargesCents:28500,charges:3,paymentsCents:9500,insurancePaymentsCents:6000,cardPaymentsCents:1500,deskPaymentsCents:2000,adjustmentsCents:2000,attendedVisits:3,collectionsPerVisitCents:3167,arCents:17000,daysInAr:35.8})
  assert.deepEqual(report.agingByPayer.rows,[{payer:'Aetna','0-30':9500,'31-60':0,'61-90':0,'91-120':0,'over-120':0,total:9500}])
  assert.deepEqual(report.agingByPatient.rows,[{clientId:noah.id,patient:'Noah Kim','0-30':0,'31-60':7500,'61-90':0,'91-120':0,'over-120':0,total:7500}])
  assert.deepEqual(report.deposits.rows.map(d=>[d.source,d.reference,d.receivedCents,d.postedCents,d.creditCents,d.unpostedCents]),[
   ['Card payments (Stripe)','1 payment',1500,1500,0,0],['ERA · Aetna','EFTPAID001',6000,6000,0,0],['Recorded at the desk','1 payment',2000,2000,0,0]])
  // The same figures as each patient's ledger.
  const mayaLedger=(await h.send('/api/balm/clients/'+maya.id,undefined,h.owner)).value.billing.ledger,noahLedger=(await noahFile()).billing.ledger
  assert.equal(report.agingByPayer.total.total,mayaLedger.insurancePendingCents+noahLedger.insurancePendingCents)
  assert.equal(report.agingByPatient.total.total,mayaLedger.patientBalanceCents+noahLedger.patientBalanceCents)
  assert.equal(report.summary.paymentsCents,mayaLedger.paymentsCents+noahLedger.paymentsCents)
  assert.equal(report.summary.adjustmentsCents,mayaLedger.adjustmentsCents+noahLedger.adjustmentsCents)
  assert.equal(report.deposits.total.receivedCents,report.summary.paymentsCents+report.deposits.total.creditCents+report.deposits.total.unpostedCents)
  assert.ok((await noahFile()).audit.some(a=>a.action==='report.financial_read'),'the named patient on the aging list is audited')

  // Export every report and reopen it.
  const csv=async kind=>{const file=await h.send(`/api/balm/reports/financial/${kind}.csv?${query}`,undefined,h.owner);assert.equal(file.status,200);assert.match(file.headers.get('content-type'),/^text\/csv/);return csvRows(file.text)}
  const summary=Object.fromEntries((await csv('summary')).slice(1))
  assert.deepEqual([summary.charges_usd,summary.payments_usd,summary.adjustments_usd,summary.collections_per_visit_usd,summary.ar_usd,summary.days_in_ar],['285.00','95.00','20.00','31.67','170.00','35.8'])
  assert.deepEqual((await csv('aging-payer'))[1],['Aetna','95.00','0.00','0.00','0.00','0.00','95.00'])
  assert.deepEqual((await csv('aging-patient'))[1],['Noah Kim','0.00','75.00','0.00','0.00','0.00','75.00'])
  const deposits=await csv('deposits');assert.equal(deposits.length,5);assert.deepEqual(deposits[2].slice(1),['ERA · Aetna','EFTPAID001','60.00','60.00','0.00','0.00','0.00','0.00','0.00']);assert.deepEqual(deposits[4].slice(3),['95.00','95.00','0.00','0.00','0.00','0.00','0.00'])
  assert.match((await h.send('/app/reports?'+query,undefined,h.owner)).text,/id="report-deposits"/)
  for(const cookie of [(await h.staff('Rosa','reception')).cookie,priya.cookie])assert.equal((await h.send('/api/balm/reports/financial',undefined,cookie)).status,403)
 },{auth:{BALM_INSURANCE_ADAPTER_URL:'https://gateway.example/submit',BALM_INSURANCE_ADAPTER_TOKEN:'fixture-gateway-key'},outbound:async request=>request.url==='https://gateway.example/submit'?Response.json({status:'submitted',reference:'fixture-batch-accepted'}):stripe.handler(request)})
})

test('REF-001: three referrals entered with NPPES lookup, two scheduled and one lost; conversion by provider and source matches REPORT-001 and its CSV',()=>{
 const calls=[],registry={'1234567893':individual('Anika','Patel','MD',['207X00000X','Orthopaedic Surgery'],'Austin'),'1609000009':individual('Lee','Wong','DO',['208100000X','Physical Medicine & Rehabilitation'],'Dallas'),'1609000017':503}
 return run(async h=>{
  await h.finishSetup()
  const {service,practitioners:[priya,sam]}=await clinic(h,['Priya','Sam'])
  const reception=await h.staff('Rosa','reception')
  const today=new Date(Date.now()+10*3600_000).toISOString().slice(0,10),later=new Date(Date.now()+(10+72)*3600_000).toISOString().slice(0,10)
  const [ana,ben,cara]=await Promise.all(['Ana','Ben','Cara'].map(first=>h.cmd('client.save',{firstName:first,lastName:'Referral',dateOfBirth:'1980-01-01'})))
  // OWN-001: the NPPES lookup is off until the owner turns it on; until then an NPI is recorded by hand, labelled not checked.
  await h.cmd('referral.npi_lookup',{npi:'1234567893'},reception.cookie,409)
  const unchecked=await h.cmd('case.open',{clientId:cara.id,receivedOn:'2026-01-01',referringFirst:'Lee',referringLast:'Wong',referringNpi:'1609000009',source:'other_provider'},reception.cookie)
  assert.equal(unchecked.npiSource,'entered'); assert.equal(calls.length,0,'no registry request while the lookup is off')
  await h.cmd('referral.nppes_setting',{enabled:'true'},reception.cookie,403)
  await h.cmd('referral.nppes_setting',{enabled:'true'})
  assert.match((await h.send('/app/clinic',undefined,h.owner)).text,/The lookup is on\./)
  // NPI lookup reads the registry; only the NPI is sent.
  const found=await h.cmd('referral.npi_lookup',{npi:'1234567893'},reception.cookie)
  assert.deepEqual([found.name,found.credential,found.kind],['Anika Patel','MD','individual'])
  assert.match(found.taxonomy,/207X00000X · Orthopaedic Surgery/)
  assert.deepEqual(calls.at(-1),{npi:'1234567893',version:'2.1'})
  await h.cmd('referral.npi_lookup',{npi:'1234567890'},reception.cookie,400)
  await h.cmd('referral.npi_lookup',{npi:'1609000025'},reception.cookie,404)
  await h.cmd('referral.npi_lookup',{npi:'1609000017'},reception.cookie,424)
  const refer=(clientId,npi,source,extra={},cookie=reception.cookie,status=200)=>h.cmd('case.open',{clientId,receivedOn:today,referringFirst:'typed',referringLast:'name',referringNpi:npi,source,diagnosis:'M25.561',reason:'Evaluate and treat',...extra},cookie,status)
  const a=await refer(ana.id,'1234567893','physician',{episodeTitle:'Right knee'})
  assert.equal(a.npiSource,'nppes'); assert.ok(a.episodeId)
  const b=await refer(ben.id,'1234567893','physician')
  await refer(cara.id,'1609000017','other_provider',{},reception.cookie,424)
  const c=await refer(cara.id,'1609000009','other_provider')
  const byHand=await refer(cara.id,'1609000017','website',{npiByHand:'on',receivedOn:'2026-01-02'})
  assert.equal(byHand.npiSource,'entered')
  await refer(cara.id,'1609000018','website',{npiByHand:'on'},reception.cookie,400)
  await refer(ana.id,'1234567893','physician',{},priya.cookie,403)
  await refer(ana.id,'1234567893','gossip',{},reception.cookie,400)
  // Schedule two: Ana's started episode, and Ben's referral started from his file.
  await h.cmd('episode.open',{clientId:ben.id,title:'Low back'},reception.cookie,400)
  const benEpisode=await h.cmd('episode.open',{clientId:ben.id,title:'Low back',start:b.id},reception.cookie)
  await h.cmd('episode.open',{clientId:ben.id,title:'Again',start:b.id},reception.cookie,409)
  await h.cmd('appointment.book',{clientId:ana.id,practitionerId:sam.id,serviceId:service.id,date:later,time:'10:00'},reception.cookie)
  const benVisit=await pastVisit(h,ben.id,priya,service.id,reception.cookie,3)
  await h.cmd('appointment.attend',{id:benVisit},reception.cookie)
  const evaluation=await h.cmd('note.write',{clientId:ben.id,appointmentId:benVisit,template:'pt.evaluation',...chartFixture('evaluation'),charges:[{code:'97161',minutes:40,parameters:'Synthetic low-complexity evaluation of lumbar movement and function'}],sections:{...chartFixture('evaluation').sections,subjective:'Low back pain 5/10.',objective:'Lumbar flexion limited.',assessment:'Mechanical low back pain.',plan:'Core program.',diagnosis:'M54.50',goals:'Lift 20 lb without pain'},totalTreatmentMinutes:40},priya.cookie)
  await h.cmd('note.sign',{id:evaluation.id,revision:1,signature:'Priya',credentials:'PT',attest:true},priya.cookie)
  await h.cmd('episode.close',{id:benEpisode.id,reason:'Discharged after one visit'},reception.cookie)
  await h.cmd('referral.lost',{id:a.id,reason:'x'},reception.cookie,409)
  await h.cmd('referral.lost',{id:c.id,reason:'Chose a clinic nearer home'},priya.cookie,403)
  await h.cmd('referral.lost',{id:c.id,reason:'Chose a clinic nearer home'},reception.cookie)
  await h.cmd('referral.lost',{id:c.id},reception.cookie,409)
  await h.cmd('episode.open',{clientId:cara.id,title:'Too late',start:c.id},reception.cookie,409)
  // The referral report: conversion by provider and by source.
  const report=(await h.send(`/api/balm/reports?from=${today}&to=${today}`,undefined,h.owner)).value.referrals
  const row=(group,name)=>report.rows.find(r=>r.group===group&&r.name===name)
  const counts=r=>['received','scheduled','evaluated','discharged','lost','open','conversion'].map(k=>r[k])
  assert.deepEqual(counts(row('source','Physician')),[2,2,1,1,0,0,100])
  assert.deepEqual(counts(row('source','Other provider')),[1,0,0,0,1,0,0])
  assert.deepEqual(counts(row('provider','Anika Patel · NPI 1234567893 (NPPES)')),[2,2,1,1,0,0,100])
  assert.deepEqual(counts(row('provider','Lee Wong · NPI 1609000009 (NPPES)')),[1,0,0,0,1,0,0])
  assert.deepEqual(counts(report.total),[3,2,1,1,1,0,66.7])
  assert.ok(!row('source','Website'),'the inclusive range leaves out the January referral')
  const csv=csvRows((await h.send(`/api/balm/reports/referrals.csv?from=${today}&to=${today}`,undefined,h.owner)).text)
  assert.deepEqual(csv[0],['by','source_or_referring_provider','received','scheduled','evaluated','discharged','lost','not_yet_scheduled','scheduled_percent'])
  assert.deepEqual(csv.slice(1),[...report.rows,{...report.total,name:'All referrals'}].map(r=>[r.group,r.name,...counts(r).map(v=>v===null?'':String(v))]),'REPORT-001 CSV matches the referral report')
  const priyaOnly=(await h.send(`/api/balm/reports?from=${today}&to=${today}&practitionerId=${priya.id}`,undefined,h.owner)).value.referrals
  assert.deepEqual(counts(priyaOnly.total),[1,1,1,1,0,0,100],'only the referral whose first visit is with Priya')
  // Staff track each referral's stage; the registry name replaces what was typed.
  const cases=(await h.send('/app/cases',undefined,reception.cookie)).text
  assert.ok(cases.includes(`id="case-${c.id}"`)&&/data-stage="lost"/.test(cases)&&/data-stage="scheduled"/.test(cases)&&/data-stage="discharged"/.test(cases))
  assert.match(cases,/NPI 1234567893: Anika Patel, MD · 207X00000X · Orthopaedic Surgery \(NPPES registry, retrieved [A-Z][a-z]{2} \d{1,2}, \d{4}\)/)
  assert.match(cases,/NPI 1609000017: entered by hand, not checked with NPPES/)
  const benFile=(await h.send('/api/balm/clients/'+ben.id,undefined,reception.cookie)).value
  assert.deepEqual(benFile.referrals.map(r=>[r.id,r.stage,r.episode_id]),[[b.id,'discharged',benEpisode.id]])
  assert.ok(!calls.some(x=>Object.keys(x).some(k=>!['npi','version'].includes(k))))
 },{outbound:nppesRegistry(registry,calls)})
})

test('ROLE-002 REPORT-001: owner reports and CSVs split room locations, explicit hours, source-note plans and first-visit referrals',()=>run(async h=>{
 await h.finishSetup()
 const {service,practitioners:[priya,sam]}=await clinic(h,['Priya','Sam'])
 const north=await h.cmd('location.save',{name:'North clinic'}),south=await h.cmd('location.save',{name:'South clinic'})
 const nr=await h.cmd('room.save',{name:'North room'}),sr=await h.cmd('room.save',{name:'South room'})
 await h.cmd('room.location',{roomId:nr.id,locationId:north.id});await h.cmd('room.location',{roomId:sr.id,locationId:south.id})
 for(const [person,location] of [[priya,north],[sam,south]])for(let day=0;day<7;day++)await h.cmd('hours.location',{window:person.id+'|'+day+'|0',locationId:location.id})
 const patient=await h.cmd('client.save',{firstName:'Synthetic',lastName:'North'}),other=await h.cmd('client.save',{firstName:'Synthetic',lastName:'South'})
 await h.cmd('episode.open',{clientId:patient.id,title:'Knee episode',start:'direct_access'})
 const v1=await pastVisit(h,patient.id,priya,service.id,h.owner,2,{roomId:nr.id}),v2=await pastVisit(h,other.id,sam,service.id,h.owner,4,{roomId:sr.id})
 for(const id of [v1,v2])await h.cmd('appointment.attend',{id})
 const note=await h.cmd('note.write',{clientId:patient.id,appointmentId:v1,template:'pt.evaluation',...chartFixture('evaluation'),sections:{...chartFixture('evaluation').sections,subjective:'Synthetic symptom',objective:'Synthetic findings',assessment:'Synthetic assessment',goals:'Synthetic goal',plan:'Synthetic plan',diagnosis:'M25.561'}},priya.cookie)
 await h.cmd('note.sign',{id:note.id,revision:1,signature:'Priya',credentials:'PT',attest:true},priya.cookie)
 const visit=(await h.state()).appointments.find(a=>a.id===v1),date=new Date(Date.parse(visit.start_at)+10*3600000).toISOString().slice(0,10)
 await h.cmd('plan.send',{clientId:patient.id,noteId:note.id,diagnoses:'M25.561',shortTermGoals:'Synthetic goal',longTermGoals:'Synthetic goal',frequencyPerWeek:1,durationWeeks:1,interventions:'Synthetic intervention',startDate:date,physicianName:'Synthetic Physician',physicianEmail:'physician@example.test',signature:'Priya',credentials:'PT',attest:true},priya.cookie)
 const to=new Date(Date.now()+10*3600000).toISOString().slice(0,10),from=new Date(Date.now()-7*86400000+10*3600000).toISOString().slice(0,10)
 const query='from='+from+'&to='+to
 const read=async locationId=>(await h.send('/api/balm/reports?'+query+'&locationId='+locationId,undefined,h.owner)).value
 const n=await read(north.id),s=await read(south.id),u=await read('unassigned'),all=(await h.send('/api/balm/reports?'+query,undefined,h.owner)).value
 assert.equal(n.visits.total.arrived,1);assert.equal(s.visits.total.arrived,1);assert.equal(u.visits.total.arrived,0);assert.equal(all.visits.total.arrived,2)
 assert.equal(n.evaluations.total.total,1);assert.equal(s.evaluations.total.total,0)
 assert.equal(n.plans.total.plans,1);assert.equal(s.plans.total.plans,0)
 assert.equal(n.payroll.total.attendedVisits,1);assert.equal(s.payroll.total.attendedVisits,1)
 assert.ok(n.utilization.total.availableMinutes>0);assert.equal(n.utilization.total.availableMinutes,s.utilization.total.availableMinutes)
 assert.equal(n.referrals.total.received,1);assert.equal(s.referrals.total.received,0)
 assert.ok(!JSON.stringify(n).includes('Synthetic North'))
 for(const kind of ['visits','plans','evaluations','utilization','payroll','referrals']){
  const csv=await h.send('/api/balm/reports/'+kind+'.csv?'+query+'&locationId='+north.id,undefined,h.owner)
  assert.equal(csv.status,200);assert.ok(csvRows(csv.text).length>=2)
 }
 const page=await h.send('/app/reports?'+query+'&locationId='+north.id,undefined,h.owner)
 assert.equal(page.status,200);assert.match(page.text,/name="locationId"/);assert.ok(page.text.includes('&amp;locationId='+north.id))
 await h.cmd('room.location',{roomId:nr.id,locationId:south.id},h.owner,409)
}))
