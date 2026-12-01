import {check,empty,field,form,h,hidden,owner,panel,select,stamp,status,textarea,usDate,zoneOf} from './shared'
import {authorizationForm} from './insurance-policy'

function authorizationRecord(s:any,r:any,controls='',onCase=false){
 const title=r.kind==='reauthorization'?'Reauthorization request':'Prior authorization request'
 const referral=onCase?'':`<br>Referral <a href="/app/cases#case-${h(r.referral_id)}">${h(r.referral_id)}</a>`
 const submission=r.submitted_on?`<p>Submission recorded: ${h(usDate(r.submitted_on,zoneOf(s)))} via ${r.channel==='availity'?'Availity':'payer portal'} · ${h(r.submission_reference)} · ${h(r.submitted_by)}</p>`:''
 const decision=r.decision?`<p>Decision recorded: ${h(r.decision)} ${h(usDate(r.decided_on,zoneOf(s)))} · ${h(r.decision_reference)} · ${h(r.decided_by)}<br>${h(r.reason)}</p>`:''
 const allowance=r.authorization_id?`<a href="/app/clients/${h(r.client_id)}#authorization-${h(r.authorization_id)}">Open authorization created from this decision</a>`:''
 return `<article id="authorization-request-${h(r.id)}"><h3>${status(r.status)} · ${title}</h3><p>Prepared ${stamp(s,r.prepared_at)} by ${h(r.prepared_by)}${referral}</p>${submission}${decision}${allowance}${controls}</article>`
}

export function authorizationRequestHistory(s:any,list:any[]|null|undefined){
 return (list??[]).map(r=>authorizationRecord(s,r,'',true)).join('')
}

export function authorizationRequestsPanel(s:any,f:any){
 const list=f.insurance?.authorizationRequests
 if(!list)return ''
 const path='/app/clients/'+f.client.id
 const choices=f.insurance.authorizationPreparation??[]
 const prepare=`<details><summary>Prepare a prior authorization request</summary><p>Choose the referral, its signed evaluation and the plan signed by the same therapist. Outcome scores must already be recorded in that evaluation. The owner reviews the fixed packet and approves its release before a biller downloads it. Submission takes place outside Balm.</p>${form('insurance.authorization_request.prepare',path,
 select('referralId','Referral',(f.referrals??[]).filter((r:any)=>r.policy_id).map((r:any)=>[r.id,usDate(r.received_on,zoneOf(s))+' · '+r.referring_first+' '+r.referring_last]))+
 select('noteId','Signed evaluation',[...new Map(choices.map((c:any)=>[c.note_id,c])).values()].map((c:any)=>[c.note_id,'Signed '+usDate(c.signed_at,zoneOf(s))]))+
 select('planId','Signed plan of care',choices.map((c:any)=>[c.plan_id,'Signed '+usDate(c.plan_signed_at,zoneOf(s))])),'Prepare authorization packet')}</details>`
 const records=list.map((r:any)=>authorizationRecord(s,r,requestControls(s,r,path))).join('')
 return panel('Authorization requests','<p>Prepare signed records, then record work completed in Availity or the payer’s portal. Balm does not submit these requests or retrieve decisions.</p>'+prepare+(records||empty('No authorization requests yet.')),'','authorization-requests')
}

function requestControls(s:any,r:any,path:string){
  const ids=hidden('id',r.id)+hidden('sha256',r.sha256)
  const releaseActive=!r.release_revoked_at&&Date.parse(r.release_expires_at)>Date.now()
  const renewal=r.kind==='reauthorization'
  const pdf='/api/balm/insurance/authorization-request/'+h(r.id)
  const review=renewal&&owner(s)&&!r.release_expires_at&&!r.release_revoked_at
   ? form('note_release.approve',path,ids+check('attest','I reviewed this exact PDF and authorize biller download for seven days.'),'Approve packet release')
   : ''
  const revoke=renewal&&owner(s)&&releaseActive
   ? form('note_release.revoke',path,hidden('id',r.id),'Revoke packet release',true)
   : ''
  const releaseStatus=renewal?`<p>${r.release_revoked_at?'Packet release revoked':releaseActive?'Packet release approved until '+stamp(s,r.release_expires_at):r.release_expires_at?'Packet release expired':'Waiting for owner review'}</p>`:''
  const original=renewal
   ? (owner(s)||releaseActive?`<p><a href="${pdf}">${owner(s)?'Review exact reauthorization packet PDF':'Download approved reauthorization packet'}</a></p>`:'')
   : owner(s)?`<p><a href="/api/balm/insurance/authorization-request/${h(r.id)}">Download fixed authorization packet</a></p>`:''
  const submission=r.status==='prepared'&&(!renewal||owner(s)||releaseActive)?`<details><summary>Record external submission</summary>${form('insurance.authorization_request.submit',path,ids+select('channel','Submitted through',[['availity','Availity'],['payer_portal','Payer portal']])+field('submittedOn','Submitted on','','date','required')+field('reference','Portal submission reference','','text','required maxlength="160"')+check('attest','I submitted this exact packet outside Balm.'),'Record submission')}</details>`:''
  const decision=r.status==='submitted'?`<details><summary>Record payer approval</summary><p>Copy the payer’s actual approved allowance and dates. This creates its authorization; Balm does not send a request or infer approval.</p>${authorizationForm(s,r.policy_id,path,undefined,'',ids+hidden('decision','approved')+field('decidedOn','Decision date','','date','required')+field('reference','Payer decision reference','','text','required maxlength="160"')+textarea('reason','Decision source and terms','','required maxlength="1000"')+check('attest','I checked this approval against the payer’s decision.'),'insurance.authorization_request.decide','Record approval and create authorization')}</details><details><summary>Record payer denial</summary>${form('insurance.authorization_request.decide',path,ids+hidden('decision','denied')+field('decidedOn','Decision date','','date','required')+field('reference','Payer decision reference','','text','required maxlength="160"')+textarea('reason','Denial reason and source','','required maxlength="1000"')+check('attest','I checked this denial against the payer’s decision.'),'Record denial')}</details>`:''
  return releaseStatus+original+review+revoke+submission+decision
}

export function reauthorizationPanel(s:any,c:any,path:string){
 const choices=c.reauthorizationPreparation
 const records=(c.authorizationRequests??[]).filter((r:any)=>r.kind==='reauthorization')
 if(!choices&&!records.length)return ''
 const byNote=new Map<string,any[]>()
 for(const choice of choices??[]){
  const plans=byNote.get(choice.note_id)??[]
  plans.push(choice)
  byNote.set(choice.note_id,plans)
 }
 const prepare=choices?.length?`<details><summary>Prepare a reauthorization packet</summary>
 <p>Choose a signed progress note and its therapist’s signed plan of care. The packet includes the outcome scores from that note.</p>
 ${[...byNote].map(([noteId,plans])=>form('insurance.authorization_request.prepare_renewal',path,
  hidden('referralId',c.referral.id)+hidden('noteId',noteId)+`<p>Progress note signed ${stamp(s,plans[0].signed_at)} by ${h(plans[0].signer_name)}</p>`+
  select('planId','Signed plan of care',plans.map(p=>[p.plan_id,'Signed '+stamp(s,p.plan_signed_at)])),'Prepare reauthorization packet')).join('')}</details>`
 : choices?'<p>A signed progress note with outcome scores and a signed plan from the same therapist are needed for this episode.</p>':''
 return `<section class="case-step" id="reauthorization-${h(c.referral.id)}"><h3>Reauthorization</h3>
 <p>After the owner reviews the packet, submit it in Availity or the payer’s portal and record the reference and payer decision here.</p>${prepare}
 ${records.map((r:any)=>authorizationRecord(s,r,requestControls(s,r,path),true)).join('')}</section>`
}
