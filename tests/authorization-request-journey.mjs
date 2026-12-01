import assert from 'node:assert/strict'
import {clinic,pastVisit,visitDate} from './clinic.mjs'
import {chartFixture} from './chart-template-journey.mjs'

export async function authorizationRequestFixture(h,custom=false){
 await h.finishSetup()
 const {service,practitioners:[priya]}=await clinic(h)
 await h.cmd('staff.save',{id:priya.id,name:'Priya Shah',email:priya.email,role:'practitioner',credentials:'PT',active:true})
 const biller=await h.staff('PriorBiller','biller'),reception=await h.staff('PriorDesk','reception')
 const payer=await h.cmd('insurance.payer.save',{name:'Synthetic Therapy Payer',payerId:'SYNTHETICBALM1',unitMethod:'cms'})
 const patient=await h.cmd('client.save',{firstName:'Maya',lastName:'River',dateOfBirth:'1988-04-02'})
 const policy=await h.cmd('insurance.policy.save',{clientId:patient.id,payerId:payer.id,memberId:'synthetic-balm-1',relationship:'18',patientSex:'F',address:'200 Oak St',city:'Austin',state:'TX',postalCode:'78701',startsOn:'2000-01-01',endsOn:'2099-12-31'})
 const referral=await h.cmd('case.open',{clientId:patient.id,policyId:policy.id,receivedOn:'2000-01-01',referringFirst:'Synthetic',referringLast:'Physician',episodeTitle:'Knee therapy',source:'physician'})
 const appointmentId=await pastVisit(h,patient.id,priya,service.id,h.owner,4,{episodeId:referral.episodeId})
 await h.cmd('appointment.attend',{id:appointmentId})
 const chosen=custom?await h.cmd('template.save',{baseKey:'pt.evaluation',title:'Knee therapy evaluation',bodyRegion:'Lower extremity',customFields:[]}):null
 const note=await h.cmd('note.write',{clientId:patient.id,appointmentId,template:chosen?.id??'pt.evaluation',...chartFixture('evaluation')},priya.cookie)
 await h.cmd('note.measure',{noteId:note.id,kind:'score',name:'LEFS',value:'42',unit:'points'},priya.cookie)
 await h.cmd('note.measure',{noteId:note.id,kind:'rom',name:'Knee flexion',side:'right',value:'95',unit:'degrees'},priya.cookie)
 const plan=await h.cmd('plan.send',{clientId:patient.id,noteId:note.id,episodeId:referral.episodeId,diagnoses:'M25.561',shortTermGoals:'Walk 10 minutes without pain',longTermGoals:'Resume independent community walking',frequencyPerWeek:2,durationWeeks:6,interventions:'Graded strengthening and gait training',startDate:await visitDate(h,appointmentId),physicianName:'Synthetic Physician',physicianEmail:'synthetic-balm-2@example.test',signature:'Priya Shah',credentials:'PT',attest:true},priya.cookie)
 const input={referralId:referral.id,noteId:note.id,planId:plan.id}
 const sign=()=>h.cmd('note.sign',{id:note.id,revision:1,signature:'Priya Shah',attest:true},priya.cookie)
 const today='2026-01-02'
 const approval={decision:'approved',decidedOn:today,reference:'synthetic-balm-5',reason:'Approved in the payer portal; reviewed written decision',number:'synthetic-balm-6',startsOn:'2000-01-01',endsOn:'2099-12-31',visits:2,bookingAction:'block',cptScope:['97161'],lowRemainder:2,attest:true}
 return {service,priya,biller,reception,payer,patient,policy,referral,appointmentId,note,plan,input,sign,today,approval}
}

export async function approveAuthorizationRelease(h,request,clientId){
 const review=await h.send('/api/balm/note-releases/'+request.id+'.pdf',undefined,h.owner)
 assert.equal(review.status,200)
 const approved=await h.cmd('note_release.approve',{...request,attest:true})
 const file=(await h.send('/api/balm/clients/'+clientId,undefined,h.owner)).value
 const release=file.noteReleases.find(r=>r.id===request.id)
 assert.equal(Date.parse(approved.expiresAt)-Date.parse(release.approved_at),7*86400000,'release lasts seven days')
 return approved
}

export async function authorizationRequestJourney(h){
 const c=await authorizationRequestFixture(h,true)
 const command='insurance.authorization_request.'
 const file=async(cookie=h.owner)=>(await h.send('/api/balm/clients/'+c.patient.id,undefined,cookie)).value
 await h.cmd(command+'prepare',c.input,h.owner,409)
 await c.sign()
 for(const cookie of [c.reception.cookie,c.priya.cookie])await h.cmd(command+'prepare',c.input,cookie,403)
 const request=await h.cmd(command+'prepare',c.input,c.biller.cookie)
 assert.equal((await h.send('/api/balm/insurance/authorization-request/'+request.id,undefined,c.biller.cookie)).status,403)
 await h.cmd('note_release.approve',{...request,attest:true},h.owner,409)
 const original=await h.send('/api/balm/insurance/authorization-request/'+request.id,undefined,h.owner)
 assert.equal(original.status,200)
 for(const text of ['Synthetic presenting condition','Walk 10 minutes without pain','LEFS: 42 points','Priya Shah','Knee flexion: 95 degrees','Synthetic precaution: protect the involved region','Perform 8 of 10 trials independently','Total treatment: 30 minutes'])assert.ok(original.text.includes(text),text+' in fixed signed packet')
 for(const cookie of ['',c.biller.cookie,c.reception.cookie,c.priya.cookie])assert.ok([401,403].includes((await h.send('/api/balm/insurance/authorization-request/'+request.id,undefined,cookie)).status))
 const client=await file(c.biller.cookie)
 assert.equal(client.notes,null,'biller never receives clinical notes')
 assert.ok(!JSON.stringify(client.insurance).includes('Synthetic presenting condition'))
 assert.deepEqual(client.insurance.authorizationPreparation.map(r=>[r.note_id,r.plan_id]),[[c.note.id,c.plan.id]],'biller receives the signed preparation choices without the clinical chart')
 assert.equal(client.insurance.authorizationRequests[0].status,'prepared')
 await h.cmd(command+'decide',{...c.approval,...request},c.biller.cookie,409)
 const submission={...request,channel:'payer_portal',submittedOn:c.today,reference:'synthetic-balm-4',attest:true}
 await h.cmd(command+'submit',{...submission,sha256:'wrong'},c.biller.cookie,409)
 for(const cookie of [c.reception.cookie,c.priya.cookie])await h.cmd(command+'submit',submission,cookie,403)
 await h.cmd(command+'submit',submission,c.biller.cookie,409)
 await h.cmd('note_release.approve',{...request,sha256:'wrong',attest:true},h.owner,409)
 await approveAuthorizationRelease(h,request,c.patient.id)
 await h.cmd(command+'submit',submission,c.biller.cookie,409)
 const received=await h.send('/api/balm/insurance/authorization-request/'+request.id,undefined,c.biller.cookie)
 assert.equal(received.status,200);assert.equal(received.text,original.text)
 await h.cmd(command+'submit',{...submission,attest:false},c.biller.cookie,400)
 await h.cmd(command+'submit',{...submission,submittedOn:'2999-01-01'},c.biller.cookie,400)
 await h.cmd(command+'submit',submission,c.biller.cookie)
 await h.cmd(command+'submit',submission,c.biller.cookie,409)
 assert.equal((await file()).insurance.authorizationRequests[0].status,'submitted')
 await h.cmd(command+'decide',{...c.approval,...request,sha256:'wrong'},c.biller.cookie,409)
 await h.cmd(command+'decide',{...c.approval,...request,attest:false},c.biller.cookie,400)
 await h.cmd(command+'decide',{...c.approval,...request,decidedOn:'2000-01-01'},c.biller.cookie,409)
 await h.cmd(command+'decide',{...c.approval,...request,decidedOn:'2999-01-01'},c.biller.cookie,409)
 const replies=await Promise.all([1,2].map(()=>h.send('/api/balm/command',{name:command+'decide',input:{...c.approval,...request}},c.biller.cookie)))
 assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
 const result=replies.find(r=>r.status===200).value.result
 const after=await file(),metadata=after.insurance.authorizationRequests.find(r=>r.id===request.id),authorization=after.insurance.authorizations.find(a=>a.id===result.authorizationId)
 assert.equal(metadata.authorization_id,authorization.id)
 assert.equal(metadata.status,'approved');assert.equal(metadata.decided_by,'priorbiller@clinic.example')
 assert.deepEqual([metadata.channel,metadata.submitted_on,metadata.submission_reference,metadata.submitted_by,metadata.decided_on,metadata.decision_reference,metadata.reason],['payer_portal',c.today,'synthetic-balm-4','priorbiller@clinic.example',c.today,c.approval.reference,c.approval.reason])
 assert.deepEqual([authorization.number,authorization.starts_on,authorization.ends_on,authorization.visits,JSON.parse(authorization.cpt_scope),authorization.booking_action],[c.approval.number,c.approval.startsOn,c.approval.endsOn,2,['97161'],'block'])
 assert.equal(authorization.policy_id,c.policy.id);assert.equal(authorization.episodeId,c.referral.episodeId)
 assert.equal(authorization.used_visits,1);assert.equal(authorization.remaining_visits,1)
 assert.ok((await h.state()).dailyClose.authorizations.some(a=>a.clientId===c.patient.id&&a.kind==='low_authorization'))
 const cases=(await h.send('/api/balm/cases',undefined,h.owner)).value.cases
 const history=cases.find(r=>r.referral.id===c.referral.id).authorizationRequests[0]
 assert.deepEqual([history.authorization_id,history.status,history.submitted_on,history.submission_reference,history.decision_reference,history.reason],[authorization.id,'approved',c.today,'synthetic-balm-4',c.approval.reference,c.approval.reason])
 await h.cmd('note.addendum',{id:c.note.id,body:'Synthetic later clinical addendum',signature:'Priya Shah',attest:true},c.priya.cookie)
 assert.equal((await h.send('/api/balm/insurance/authorization-request/'+request.id,undefined,h.owner)).text,original.text,'later clinical additions cannot rewrite submitted packet')
 await h.cmd('client.erase',{id:c.patient.id},h.owner,409)
 const audit=[];let auditBefore=''
 do{const page=(await h.send('/api/balm/clients/'+c.patient.id+(auditBefore?'?auditBefore='+auditBefore:''),undefined,h.owner)).value;audit.push(...page.audit);auditBefore=page.auditPage.older}while(auditBefore)
 for(const action of ['insurance.authorization_request_prepared','insurance.authorization_submission_recorded','insurance.authorization_decision_recorded','insurance.authorization_packet_downloaded','insurance.authorization_request_read','insurance.authorization_requests_read','insurance.authorization_preparation_choices_read','note_release.reviewed','note_release.approved','note_release.downloaded'])assert.ok(audit.some(a=>a.action===action),action+' audited')
 await h.cmd('note_release.revoke',{id:request.id})
 assert.equal((await h.send('/api/balm/insurance/authorization-request/'+request.id,undefined,c.biller.cookie)).status,403)
 const denied=await h.cmd(command+'prepare',c.input)
 await h.cmd(command+'submit',{...submission,...denied},h.owner,409)
 assert.equal((await h.send('/api/balm/insurance/authorization-request/'+denied.id,undefined,h.owner)).status,200)
 await h.cmd(command+'submit',{...submission,...denied},h.owner)
 await h.cmd(command+'decide',{...denied,decision:'denied',decidedOn:c.today,reference:'synthetic-balm-7',reason:'Payer requested further clinical support',attest:true},h.owner)
 assert.equal((await file()).insurance.authorizations.length,1,'denial creates no authorization')
 const raced=await h.cmd(command+'prepare',c.input)
 await h.send('/api/balm/insurance/authorization-request/'+raced.id,undefined,h.owner)
 await h.cmd(command+'submit',{...submission,...raced})
 const race=await Promise.all(['approved','denied'].map(decision=>h.send('/api/balm/command',{name:command+'decide',input:{...c.approval,...raced,decision}},h.owner)))
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409],'approval and denial compete for one decision')
 const racedFile=await file(),racedRecord=racedFile.insurance.authorizationRequests.find(r=>r.id===raced.id)
 assert.equal(racedFile.insurance.authorizations.length,racedRecord.status==='approved'?2:1,'only the winning approval creates allowance')
 assert.equal(racedFile.insurance.authorizationRequests.filter(r=>r.id===raced.id&&r.decision).length,1)
 const unscored=await h.cmd('note.write',{clientId:c.patient.id,episodeId:c.referral.episodeId,template:'pt.evaluation',...chartFixture('evaluation')},c.priya.cookie)
 const unscoredPlan=await h.cmd('plan.send',{clientId:c.patient.id,noteId:unscored.id,episodeId:c.referral.episodeId,diagnoses:'M25.561',shortTermGoals:'Walk 10 minutes without pain',longTermGoals:'Resume independent community walking',frequencyPerWeek:2,durationWeeks:6,interventions:'Graded strengthening and gait training',startDate:'2026-01-01',physicianName:'Synthetic Physician',physicianEmail:'synthetic-balm-2@example.test',signature:'Priya Shah',credentials:'PT',attest:true},c.priya.cookie)
 await h.cmd('note.sign',{id:unscored.id,revision:1,signature:'Priya Shah',attest:true},c.priya.cookie)
 await h.cmd(command+'prepare',{...c.input,planId:unscoredPlan.id},c.biller.cookie,409)
 await h.cmd(command+'prepare',{...c.input,noteId:unscored.id,planId:unscoredPlan.id},c.biller.cookie,409)
 const expired=await h.cmd(command+'prepare',c.input)
 // Historical approved state supplies the elapsed-time fixture; access uses the public doors.
 await h.db.prepare('INSERT INTO bm_note_release_approvals(release_id,sha256,approved_at,approved_by,expires_at) VALUES(?,?,?,?,?)').bind(expired.id,expired.sha256,'2000-01-01T00:00:00.000Z',h.auth.OWNER_EMAIL,'2000-01-08T00:00:00.000Z').run()
 assert.equal((await h.send('/api/balm/note-releases/'+expired.id+'.pdf',undefined,c.biller.cookie)).status,403,'expired approved release refuses download')
 assert.equal((await h.send('/api/balm/insurance/authorization-request/'+expired.id,undefined,c.biller.cookie)).status,403,'the authorization packet cannot bypass expiry')
 await h.db.prepare('INSERT INTO bm_audit(at,actor_email,actor_role,action,client_id,subject_id,detail) VALUES(?,?,?,?,?,?,?)').bind('2000-01-02T00:00:00.000Z','priorbiller@clinic.example','biller','note_release.downloaded',c.patient.id,expired.id,'Historical download before expiry').run()
 await h.cmd(command+'submit',{...submission,...expired},c.biller.cookie,409)
 assert.equal(h.outboundRequests.filter(r=>!r.origin.includes('resend')).length,0,'manual request flow makes no payer call')
 assert.equal(h.mail.filter(m=>m.attachments?.length).length,0,'no packet is mailed')
 return {...c,request,denied,authorization,original:original.text}
}

export async function reauthorizationJourney(h){
 const c=await authorizationRequestFixture(h)
 await c.sign()
 const command='insurance.authorization_request.'
 const action=(name,input,cookie)=>h.form('/app/action?name='+name+'&returnTo=%2Fapp%2Fcases',input,cookie)
 const cases=async(cookie)=>(await h.send('/api/balm/cases',undefined,cookie)).value.cases
 const page=cookie=>h.send('/app/cases',undefined,cookie)
 const dossier=async()=>(await h.send('/api/balm/clients/'+c.patient.id,undefined,h.owner)).value
 await h.cmd('insurance.authorization.save',{policyId:c.policy.id,episodeId:c.referral.episodeId,number:'SYNTHETIC-ORIGINAL',startsOn:'2000-01-01',endsOn:'2099-12-31',visits:3})
 const another=await h.cmd('case.open',{clientId:c.patient.id,policyId:c.policy.id,receivedOn:'2000-02-01',referringFirst:'Other',referringLast:'Physician',episodeTitle:'Separate plan'})
 const visit=await pastVisit(h,c.patient.id,c.priya,c.service.id,h.owner,2,{episodeId:c.referral.episodeId,acknowledgeInsurance:true})
 await h.cmd('appointment.attend',{id:visit})
 const template=await h.cmd('template.save',{baseKey:'pt.progress',title:'Knee therapy progress',bodyRegion:'Lower extremity',customFields:[]})
 const progress=await h.cmd('note.write',{clientId:c.patient.id,appointmentId:visit,template:template.id,...chartFixture('progress')},c.priya.cookie)
 const sources={...c.input,noteId:progress.id}
 await h.cmd(command+'prepare_renewal',c.input,c.biller.cookie,409)
 await h.cmd('note.measure',{noteId:progress.id,kind:'score',name:'LEFS',value:'58',unit:'points'},c.priya.cookie)
 await h.cmd(command+'prepare_renewal',sources,c.biller.cookie,409)
 await h.cmd('note.sign',{id:progress.id,revision:1,signature:'Priya Shah',attest:true},c.priya.cookie)
 await h.cmd(command+'prepare_renewal',{...sources,referralId:another.id},c.biller.cookie,409)
 await h.cmd(command+'prepare_renewal',sources,c.reception.cookie,403)
 const list=await cases(c.biller.cookie)
 assert.deepEqual(list.find(r=>r.referral.id===c.referral.id).reauthorizationPreparation.map(x=>[x.note_id,x.plan_id]),[[progress.id,c.plan.id]])
 assert.deepEqual(list.find(r=>r.referral.id===another.id).reauthorizationPreparation,[])
 assert.equal(list.find(r=>r.referral.id===another.id).stages.find(stage=>stage.id==='authorization').text,'No authorization on file')
 assert.equal((await cases(c.reception.cookie)).find(r=>r.referral.id===c.referral.id).reauthorizationPreparation,null)
 const initial=await page(c.biller.cookie)
 assert.equal(initial.status,200)
 assert.match(initial.text,/Prepare a reauthorization packet/)
 assert.ok(initial.text.includes('name="noteId" value="'+progress.id+'"'))
 assert.doesNotMatch(initial.text,/Synthetic objective comparison|LEFS: 58 points/)
 assert.doesNotMatch((await page(c.reception.cookie)).text,/Prepare a reauthorization packet/)
 assert.equal((await action(command+'prepare_renewal',sources,c.biller.cookie)).status,303)
 const requestForCase=async()=>(await cases(c.biller.cookie)).find(r=>r.referral.id===c.referral.id).authorizationRequests[0]
 const old=await requestForCase()
 const pdf=(id,cookie)=>h.send('/api/balm/insurance/authorization-request/'+id,undefined,cookie)
 const original=await pdf(old.id,h.owner)
 assert.equal(original.status,200)
 for(const phrase of ['Reauthorization request','Signed progress note','Synthetic objective comparison','Signed plan of care','Walk 10 minutes without pain','LEFS: 58 points'])assert.ok(original.text.includes(phrase),phrase)
 assert.doesNotMatch(original.text,/LEFS: 42 points/)
 // A later addendum leaves the reviewed original intact. Its prior digest cannot approve a new packet.
 await h.cmd('note.addendum',{id:progress.id,body:'Synthetic later progress addendum',signature:'Priya Shah',attest:true},c.priya.cookie)
 const request=await h.cmd(command+'prepare_renewal',sources,c.biller.cookie)
 assert.notEqual(request.sha256,old.sha256)
 assert.equal((await pdf(old.id,h.owner)).text,original.text)
 const submission={id:request.id,sha256:request.sha256,channel:'availity',submittedOn:c.today,reference:'SYNTHETIC-RENEWAL-RECEIPT',attest:'on'}
 const release={id:request.id,sha256:request.sha256,attest:'on'}
 assert.equal((await pdf(request.id,c.biller.cookie)).status,403)
 assert.doesNotMatch((await page(c.biller.cookie)).text,/Download approved reauthorization packet|Record external submission/)
 await h.cmd(command+'submit',submission,c.biller.cookie,409)
 const review=await pdf(request.id,h.owner)
 assert.equal(review.status,200)
 assert.match(review.text,/Synthetic later progress addendum/)
 assert.match((await page(h.owner)).text,/Approve packet release/)
 assert.equal((await action('note_release.approve',{...release,sha256:old.sha256},h.owner)).status,409)
 assert.equal((await pdf(request.id,c.biller.cookie)).status,403)
 assert.equal((await action('note_release.approve',release,h.owner)).status,303)
 assert.match((await page(c.biller.cookie)).text,/Download approved reauthorization packet/)
 await h.cmd(command+'submit',submission,c.biller.cookie,409)
 assert.equal((await pdf(request.id,c.biller.cookie)).text,review.text)
 assert.equal((await action(command+'submit',submission,c.biller.cookie)).status,303)
 assert.match((await page(c.biller.cookie)).text,/SYNTHETIC-RENEWAL-RECEIPT/)
 assert.equal((await dossier()).insurance.authorizations.length,1)

 const startsOn=new Date(Date.now()+2*86400000).toISOString().slice(0,10)
 const approval={...c.approval,id:request.id,sha256:request.sha256,reference:'SYNTHETIC-RENEWAL-DECISION',number:'SYNTHETIC-RENEWED',startsOn,visits:'4',cptCodes:'97110',attest:'on'}
 delete approval.cptScope
 const decisions=await Promise.all([approval,approval].map(input=>action(command+'decide',input,c.biller.cookie)))
 assert.deepEqual(decisions.map(r=>r.status).sort(),[303,409])
 const file=await dossier()
 assert.equal(file.insurance.authorizations.length,2,'one new allowance beside the original')
 const renewal=file.insurance.authorizations.find(a=>a.number===approval.number)
 assert.deepEqual([renewal.policy_id,renewal.episodeId,renewal.allowance_kind,renewal.visits,renewal.remaining_visits,renewal.starts_on,renewal.booking_action,renewal.cpt_scope],
  [c.policy.id,c.referral.episodeId,'visits',4,4,startsOn,'block','["97110"]'])
 const history=(await cases(c.biller.cookie)).find(r=>r.referral.id===c.referral.id).authorizationRequests.find(r=>r.id===request.id)
 assert.deepEqual([history.kind,history.status,history.submission_reference,history.decision_reference,history.authorization_id],
  ['reauthorization','approved',submission.reference,approval.reference,renewal.id])
 const complete=await page(c.biller.cookie)
 assert.match(complete.text,/Decision recorded: approved/)
 assert.ok(complete.text.includes('#authorization-'+renewal.id))
 await h.cmd('appointment.book',{clientId:c.patient.id,episodeId:c.referral.episodeId,practitionerId:c.priya.id,serviceId:c.service.id,date:startsOn,time:'11:00'})
 const reserved=(await dossier()).insurance.authorizations.find(a=>a.id===renewal.id)
 assert.deepEqual([reserved.reserved_visits,reserved.remaining_visits],[1,3])
 assert.equal(h.outboundRequests.filter(r=>!r.origin.includes('resend')).length,0)
 assert.equal(h.mail.filter(m=>m.attachments?.length).length,0)
}
