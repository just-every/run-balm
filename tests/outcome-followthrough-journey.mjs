import assert from 'node:assert/strict'
import {clinic,pastVisit} from './clinic.mjs'
import {portalLogin} from './portal-billing.mjs'

/** Real staff and patient doors; the harness substitutes only external network services. */
export async function outcomeFollowthroughJourney(h,onStage=async()=>{}){
 await h.finishSetup()
 const {service,practitioners:[priya,other]}=await clinic(h,['Priya','Other'])
 const desk=await h.staff('OutcomeDesk','reception')
 const patient=await h.cmd('client.save',{firstName:'Mara',lastName:'Outcome',email:'mara@patient.example'})
 await pastVisit(h,patient.id,priya,service.id)
 const knee=await h.cmd('episode.open',{clientId:patient.id,title:'Knee recovery',start:'direct_access'})
 const back=await h.cmd('episode.open',{clientId:patient.id,title:'Back recovery',start:'direct_access'})
 const exercise=await h.cmd('exercise.assign',{clientId:patient.id,title:'Knee extension',sets:2,reps:10,frequency:'Daily',instructions:'Follow your assigned dosage.'},priya.cookie)
 const excluded=await h.cmd('exercise.assign',{clientId:patient.id,title:'Separate back program',sets:2,reps:5,frequency:'Daily',instructions:'Separate episode dosage.'},priya.cookie)
 const formDraft=await h.cmd('intake.prepare',{title:'Episode PSFS',questions:[{id:'reason',label:'Reason',type:'short',required:false}],instruments:[{kind:'psfs',items:['Synthetic stairs task','Synthetic walking task']}]})
 const published=await h.cmd('intake.publish',{id:formDraft.id})
 const enrollment={clientId:patient.id,episodeId:knee.id,formId:published.id,exerciseIds:[exercise.id],checkins:true,cadenceDays:7,responseDays:0,maxCycles:2,consent:true,consentRecord:'Patient requested episode updates and one same-day follow-up, recorded by treating therapist.'}
 await h.cmd('outcome.enroll',enrollment,desk.cookie,403)
 await h.cmd('outcome.enroll',enrollment,other.cookie,404)
 await h.cmd('outcome.enroll',{...enrollment,consent:false},priya.cookie,400)
 const agent=await h.cmd('agent.create',{label:'Outcome refusal',scopes:['appointments.read']})
 const agentRead=await h.send('/api/balm/agent/command',{name:'outcome.read',input:{clientId:patient.id}},'',{authorization:'Bearer '+agent.token})
 assert.equal(agentRead.status,403)
 assert.ok(!agentRead.text.includes('Synthetic stairs task'))
 const schedule=await h.cmd('outcome.enroll',enrollment,priya.cookie)
 const request=await h.cmd('outcome.prepare',{id:schedule.id},priya.cookie)
 assert.equal((await h.cmd('outcome.prepare',{id:schedule.id},priya.cookie)).id,request.id)
 const read=()=>h.cmd('outcome.read',{clientId:patient.id},priya.cookie)
 let state=await read(),proposal=state.requests.find(r=>r.id===request.id).proposal
 const initialMail=h.mail.filter(m=>m.to.includes('mara@patient.example')).length
 assert.equal(initialMail,0)
 await h.cmd('outcome.approve',{id:request.id,digest:'stale',consent:true,consentRecord:'Confirmed'},priya.cookie,409)
 await h.cmd('outcome.approve',{id:request.id,digest:proposal.digest,consent:true,consentRecord:'Patient opted in for this request.'},desk.cookie,403)
 const approval={id:request.id,digest:proposal.digest,consent:true,consentRecord:'Patient opted in for this request.'}
 assert.equal((await h.cmd('outcome.approve',approval,priya.cookie)).state,'accepted')
 state=await read();proposal=state.requests.find(r=>r.id===request.id).proposal
 assert.equal(proposal.kind,'followup')
 // The shared cap counts the accepted initial attempt before allowing another contact.
 await h.cmd('outcome.approve',{...approval,digest:proposal.digest},priya.cookie,409)
 await h.cmd('followups.settings',{kind:'missed',enabled:false,delayDays:0,repeatDays:1,maxSends:1,contactLimit:2})
 assert.equal((await h.cmd('outcome.approve',{...approval,digest:proposal.digest},priya.cookie)).state,'accepted')
 await h.cmd('outcome.approve',{...approval,digest:proposal.digest},priya.cookie,409)
 assert.equal(h.mail.filter(m=>m.to.includes('mara@patient.example')).length,2)
 assert.ok(h.mail.filter(m=>m.to.includes('mara@patient.example')).every(m=>!m.text.includes('Knee')&&!m.text.includes('PSFS')&&!m.text.includes('Mara')))
 let missing=await h.cmd('outcome.brief',{episodeId:knee.id},priya.cookie)
 assert.ok(missing.openQuestions.some(q=>q.includes('no response')))
 const patientCookie=await portalLogin(h,'mara@patient.example'),filePath='/app/clients/'+patient.id
 await onStage({stage:'patient-request',h,patient,priya,patientCookie,filePath,knee,back})
 const page=await h.send('/portal/home',undefined,patientCookie)
 assert.equal(page.status,200,page.text);assert.match(page.text,/Synthetic stairs task/)
 const bad=await h.form('/portal/action',{name:'outcome.respond',id:request.id,q_out_psfs_1:'11',q_out_psfs_2:'6',adherence:'2',planned:'3'},patientCookie)
 assert.equal(bad.status,400)
 assert.equal((await h.form('/portal/action',{name:'exercise.done',id:exercise.id},patientCookie)).status,303)
 assert.equal((await h.form('/portal/action',{name:'exercise.done',id:excluded.id},patientCookie)).status,303)
 const revised=await h.cmd('intake.prepare',{title:'Revised episode PSFS',questions:[{id:'reason',label:'Reason',type:'short',required:false}],instruments:[{kind:'psfs',items:['Revised synthetic task']}]})
 await h.cmd('intake.publish',{id:revised.id})
 const response={name:'outcome.respond',id:request.id,q_out_psfs_1:'4',q_out_psfs_2:'6',adherence:'2',planned:'3',question:'Can we discuss stair confidence at our next visit?'}
 assert.equal((await h.form('/portal/action',response,patientCookie)).status,303)
 assert.equal((await h.form('/portal/action',response,patientCookie)).status,409)
 state=await read();assert.equal(state.requests.find(r=>r.id===request.id).proposal.blocked,'Response received')
 const brief=await h.cmd('outcome.brief',{episodeId:knee.id},priya.cookie)
 assert.equal(brief.scores[0].scores[0].score,5)
 assert.equal(brief.scores[0].formId,published.id)
 const foreign=await h.cmd('client.save',{firstName:'Una',lastName:'Private',email:'una@patient.example'})
 const foreignCookie=await portalLogin(h,'una@patient.example')
 assert.equal((await h.form('/portal/action',response,foreignCookie)).status,404)
 assert.equal(brief.checkins[0].adherence,2);assert.equal(brief.checkins[0].planned,3)
 assert.equal(brief.adherence.length,1);assert.equal(brief.adherence[0].loggedSessions,1)
 assert.ok(brief.citations.some(c=>c.kind==='response'&&c.id===brief.scores[0].responseId))
 assert.ok(brief.openQuestions.some(q=>q.includes('stair confidence')))
 assert.ok(!JSON.stringify(brief).includes('Separate back program'))
 await h.cmd('outcome.brief',{episodeId:knee.id},desk.cookie,403)
 await h.cmd('outcome.read',{clientId:patient.id},other.cookie,404)
 await onStage({stage:'clinician-brief',h,patient,priya,patientCookie,filePath,knee,back,brief})
 const report=await h.cmd('note.write',{clientId:patient.id,episodeId:knee.id,template:'pt.progress',sections:{period:'Episode review',subjective:'Patient reports improved confidence.',objective:brief.body,assessment:'Clinician interpretation: progress remains limited by stair confidence. Reviewed patient-reported scores and logs.',goals:'Discuss stair goal at next visit.',plan:'Continue the existing clinician-selected plan pending reassessment.'}},priya.cookie)
 const filed=await h.send('/api/balm/clients/'+patient.id,undefined,priya.cookie)
 assert.equal(filed.value.notes.find(n=>n.id===report.id).episodeId,knee.id)
 const amended=await h.cmd('note.amend',{id:report.id,revision:1,sections:{period:'Episode review',subjective:'Patient reports improved confidence.',objective:brief.body,assessment:'Clinician edited: reported adherence is incomplete and needs discussion at the next visit.',goals:'Discuss stair goal at next visit.',plan:'Continue the existing clinician-selected plan pending reassessment.'}},priya.cookie)
 assert.equal(amended.revision,2)
 const chart=await h.send(filePath,undefined,priya.cookie)
 assert.equal(chart.status,200,chart.text);assert.match(chart.text,/Clinician edited/)
 await onStage({stage:'edited-report',h,patient,priya,patientCookie,filePath,knee,back,brief,note:report})
 // Stop immediately invalidates pending preparation and the patient's unanswered tasks.
 await h.cmd('outcome.stop',{id:schedule.id},priya.cookie)
 await h.cmd('outcome.prepare',{id:schedule.id},priya.cookie,409)
 await h.cmd('outcome.approve',approval,priya.cookie,409)
 return {patient,priya,patientCookie,filePath,knee,back,brief,note:report}
}

export async function scheduledOutcomeReviewJourney(h){
 await h.finishSetup()
 const {service,practitioners:[priya,other]}=await clinic(h,['Priya','Other'])
 const desk=await h.staff('OutcomeDesk','reception')
 const draft=await h.cmd('intake.prepare',{title:'Scheduled PSFS',questions:[{id:'reason',label:'Reason',type:'short',required:false}],instruments:[{kind:'psfs',items:['Climb stairs']}]})
 const form=await h.cmd('intake.publish',{id:draft.id})
 const firstDue=Date.now()-60_000,day=86_400_000
 async function enroll(name,responseDays){
  const email=name.toLowerCase()+'@patient.example'
  const patient=await h.cmd('client.save',{firstName:name,lastName:'Outcome',email})
  await pastVisit(h,patient.id,priya,service.id,h.owner,++visitOffset)
  const episode=await h.cmd('episode.open',{clientId:patient.id,title:name+' episode',start:'direct_access'})
  await h.cmd('outcome.enroll',{clientId:patient.id,episodeId:episode.id,formId:form.id,startAt:new Date(firstDue).toISOString(),cadenceDays:7,responseDays,maxCycles:1,consent:true,consentRecord:'Patient opted in to episode questionnaires.'},priya.cookie)
  const read=()=>h.cmd('outcome.read',{clientId:patient.id},priya.cookie)
  return {patient,episode,email,read}
 }
 let visitOffset=0
 const missed=await enroll('Missed',0),answered=await enroll('Answered',0),closed=await enroll('Closed',0),waiting=await enroll('Waiting',2)
 const worker=await h.mf.getWorker(),tick=scheduledTime=>worker.scheduled({scheduledTime,cron:'* * * * *'})
 const queue=async(cookie=priya.cookie)=>{
  const page=await h.send('/app',undefined,cookie)
  assert.equal(page.status,200,page.text)
  return page.text.match(/<section[^>]*id="outcome-review"[\s\S]*?<\/section>/)?.[0]??''
 }
 await tick(firstDue-1)
 assert.equal(await queue(),'')
 assert.equal((await missed.read()).requests.length,0)
 const outbound=h.outboundRequests.length
 await Promise.all([tick(firstDue),tick(firstDue)])
 assert.equal(h.outboundRequests.length,outbound)
 const initial=await queue()
 assert.equal((initial.match(/Questionnaire or check-in due/g)??[]).length,4)
 assert.equal(await queue(other.cookie),'')
 assert.equal(await queue(desk.cookie),'')
 const approve=(request,cookie=priya.cookie)=>h.cmd('outcome.approve',{id:request.id,digest:request.proposal.digest,consent:true,consentRecord:'Patient consent confirmed for this send.'},cookie)
 for(const subject of [missed,answered,closed,waiting]){
  const {requests}=await subject.read()
  assert.equal(requests.length,1)
  assert.match(initial,new RegExp(`/app/clients/${subject.patient.id}#outcome-${requests[0].id}`))
  assert.equal((await approve(requests[0])).state,'accepted')
 }
 const answeredRequest=(await answered.read()).requests[0]
 const patientCookie=await portalLogin(h,answered.email)
 assert.equal((await h.form('/portal/action',{name:'outcome.respond',id:answeredRequest.id,q_out_psfs_1:'5'},patientCookie)).status,303)
 await h.cmd('episode.close',{id:closed.episode.id},priya.cookie)
 const sentAt=Date.parse((await missed.read()).requests[0].proposal.attempts[0].attempted_at)
 const beforeFollowup=h.outboundRequests.length
 await tick(sentAt+60_000)
 assert.equal(await queue(),'','The initial attempt uses the default one-contact budget.')
 const contactSettings={kind:'missed',enabled:false,delayDays:0,repeatDays:1,maxSends:1}
 await h.cmd('followups.settings',{...contactSettings,contactLimit:2})
 await Promise.all([tick(sentAt+60_000),tick(sentAt+60_000)])
 await tick(sentAt+day)
 const review=await queue()
 const request=(await missed.read()).requests[0]
 assert.equal((review.match(/Follow-up due/g)??[]).length,1)
 assert.match(review,new RegExp(`/app/clients/${missed.patient.id}#outcome-${request.id}`))
 assert.doesNotMatch(review,/Answered episode|Closed episode|Waiting episode/)
 assert.equal(request.proposal.attempts[0].followup_queued_at,new Date(sentAt+60_000).toISOString())
 for(const subject of [answered,closed,waiting])assert.equal((await subject.read()).requests[0].proposal.attempts[0].followup_queued_at,null)
 assert.equal(h.outboundRequests.length,beforeFollowup)
 const chartPath='/app/clients/'+missed.patient.id
 await h.cmd('followups.settings',{...contactSettings,contactLimit:1})
 assert.equal(await queue(),'','A queued follow-up needs current room under the contact cap.')
 const blockedChart=await h.send(chartPath,undefined,priya.cookie)
 assert.equal(blockedChart.status,200,blockedChart.text)
 assert.match(blockedChart.text,/Clinic contact limit reached/)
 assert.doesNotMatch(blockedChart.text,/Approve followup send/)
 await h.cmd('outcome.approve',{id:request.id,digest:request.proposal.digest,consent:true,consentRecord:'Patient consent confirmed for this send.'},priya.cookie,409)
 assert.equal(h.outboundRequests.length,beforeFollowup)
 await h.cmd('followups.settings',{...contactSettings,contactLimit:2})
 assert.equal(await queue(),review,'The same pending review returns without a second tick.')
 const chart=await h.send(chartPath,undefined,priya.cookie)
 assert.equal(chart.status,200,chart.text)
 assert.match(chart.text,/Approve followup send/)
 const action='/app/action?name=outcome.approve&returnTo='+encodeURIComponent(chartPath)
 const approved=await h.form(action,{id:request.id,digest:request.proposal.digest,consent:'on',consentRecord:'Patient consent confirmed for this send.'},priya.cookie)
 assert.equal(approved.status,303,approved.text)
 assert.equal((await missed.read()).requests[0].proposal.attempts.filter(a=>a.kind==='followup').length,1)
 await tick(sentAt+day)
 assert.equal(await queue(),'')
 assert.equal(h.mail.filter(message=>message.to.includes(missed.email)).length,2)
}
