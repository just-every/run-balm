import {audit,commit,day,guard,id,insist,now,one,rows,sha256,stmt,text,type Actor,type Data} from '../domain/model'
import {biller} from '../domain/role-access'
import {releasePdf} from '../domain/payer-note-releases'
import {noteTemplate} from '../charting/template-catalog'
import {pdf,type Block} from '../payments/pdf'
import {insuranceActor,clientGuard} from './access'
import {authorizationWrite} from './setup'

const allowed=(who:Actor)=>insist(who.role==='owner'||biller(who),'authorization_request_requires_owner_or_biller',403)
const filing=(kind:string,column:string)=>`COALESCE((SELECT episode_id FROM bm_episode_records WHERE record_kind='${kind}' AND record_id=${column}),'')`
const noteEpisode=`CASE WHEN n.appointment_id IS NULL THEN ${filing('note','n.id')} ELSE ${filing('visit','n.appointment_id')} END`
const cosignedRevision=`s.note_id=n.id AND s.revision=n.signed_revision AND r.decision='cosigned'`
const signingTherapist=`COALESCE((SELECT s.supervisor_id FROM bm_note_submissions s
 JOIN bm_note_reviews r ON r.submission_id=s.id WHERE ${cosignedRevision}),n.author_id)`
const hasScores="EXISTS(SELECT 1 FROM bm_measures m WHERE m.note_id=n.id AND m.kind='score')"
const requestGuard=(db:D1Database,r:Data)=>guard(db,`EXISTS(SELECT 1 FROM bm_referrals f JOIN bm_policies p ON p.id=f.policy_id AND p.client_id=f.client_id JOIN bm_clients c ON c.id=f.client_id WHERE f.id=? AND f.client_id=? AND f.policy_id=? AND COALESCE(f.episode_id,'')=? AND c.erased_at IS NULL AND p.payer_id=? AND p.member_id=?)`,r.referral_id,r.client_id,r.policy_id,r.episode_id??'',JSON.parse(r.payload).payerId,JSON.parse(r.payload).member)

async function requestFor(db:D1Database,who:Actor,key:unknown){
 const r=await one(db,'SELECT * FROM bm_authorization_requests WHERE id=?',text(key,'request',100))
 insist(r,'authorization_request_not_found',404)
 await commit(db,who,[clientGuard(db,who,r.client_id),audit(db,who,'insurance.authorization_request_read',r.client_id,r.id)])
 return r
}

function packet(payload:Data){
 const renewal=payload.kind==='reauthorization'
 const n=renewal?payload.progressNote:payload.evaluation,p=payload.plan,clinical=JSON.parse(n.clinical??'{}'),documentation=JSON.parse(n.documentation??'{}'),charges:Data[]=JSON.parse(n.charges??'[]')
 const blocks:Block[]=[{kind:'facts',rows:[['Patient',payload.patient],['Payer',payload.payer],['Member',payload.member],['Referral',payload.referralId],['Prepared by',payload.preparedBy]]},
 {kind:'heading',text:renewal?'Signed progress note':'Signed evaluation'},
 {kind:'notes',lines:[...(n.sections?JSON.parse(n.sections).flatMap((s:Data)=>[s.label,s.text]):[n.body]),'Signed by '+n.signer_name+' at '+n.signed_at,'Signature digest '+n.signed_sha256,'Precautions: '+(clinical.precautions||'None recorded'),...(clinical.goals??[]).map((g:Data)=>g.term+' goal: '+g.text+'; target '+g.target+'; deadline '+g.deadline+'; status '+g.status),...charges.map(c=>'Procedure '+c.code+': '+c.minutes+' minutes'+(c.parameters?' · '+c.parameters:'')),...['totalTreatmentMinutes','totalTimedMinutes'].filter(k=>documentation[k]!=null).map(k=>(k==='totalTreatmentMinutes'?'Total treatment':'Total timed treatment')+': '+documentation[k]+' minutes'),...payload.measures.filter((m:Data)=>m.kind!=='score').map((m:Data)=>m.name+': '+m.value+' '+m.unit+' · '+m.side+(m.sets?' · '+m.sets+' sets of '+m.reps:'')),...payload.addenda.flatMap((a:Data)=>['Addendum '+a.written_at+' by '+a.signer_name,a.body])]},
 {kind:'heading',text:'Signed plan of care'},
 {kind:'notes',lines:[p.content.diagnoses,p.content.shortTermGoals,p.content.longTermGoals,p.content.interventions,'Frequency '+p.content.frequencyPerWeek+' per week for '+p.content.durationWeeks+' weeks, starting '+p.content.startDate,'Therapist '+p.therapist_name+', '+p.therapist_credentials+' signed '+p.created_at,'Plan digest '+p.content_sha256,...(p.certified_at?['Physician '+p.certifier_name+' certified '+p.certified_at]:['Physician certification pending'])]},
 {kind:'heading',text:renewal?'Outcome scores from the signed progress note':'Outcome scores from the signed evaluation'},
 {kind:'notes',lines:payload.scores.map((m:Data)=>m.name+': '+m.value+' '+m.unit)}]
 if(payload.authorSignature){
  const s=payload.authorSignature
  blocks.splice(3,0,{kind:'notes',lines:[`Author ${s.author_name}, ${s.author_credentials} signed ${s.submitted_at}`,`Author signature digest ${s.sha256}`]})
 }
 return pdf({header:renewal?'Reauthorization request':'Prior authorization request',title:'Prepared records for payer portal',blocks})
}

/** Staff prepare fixed packets; the existing reviewed release controls clinical reads. */
export async function authorizationRequestCommand(db:D1Database,initial:Actor,name:string,input:Data){
 const who=await insuranceActor(db,initial,true);allowed(who)
 const renewal=name==='insurance.authorization_request.prepare_renewal'
 if(renewal||name==='insurance.authorization_request.prepare'){
  const epoch=(await one(db,'SELECT version FROM bm_retention_epoch WHERE id=1'))!.version
  const referral=await one(db,`SELECT f.*,p.member_id,p.payer_id,p.version AS policy_version,y.name AS payer,c.first_name,c.last_name,e.id AS open_episode_id FROM bm_referrals f JOIN bm_policies p ON p.id=f.policy_id AND p.client_id=f.client_id JOIN bm_payers y ON y.id=p.payer_id JOIN bm_clients c ON c.id=f.client_id LEFT JOIN bm_episodes e ON e.id=f.episode_id AND e.client_id=f.client_id AND e.closed_at IS NULL WHERE f.id=? AND c.erased_at IS NULL`,text(input.referralId,'referral',100))
  insist(referral,'insured_referral_not_found',404)
  if(renewal)insist(referral.open_episode_id&&!referral.lost_at,'open_referral_episode_required_for_reauthorization',409)
  const note=await one(db,`SELECT n.*,r.body,r.sections,r.clinical,r.charges,r.documentation,${noteEpisode} AS episode${renewal?`,${signingTherapist} AS signing_therapist`:''}
   FROM bm_notes n JOIN bm_note_revisions r ON r.note_id=n.id AND r.number=n.signed_revision WHERE n.id=? AND n.client_id=? AND n.signed_at IS NOT NULL`,text(input.noteId,'note',100),referral.client_id)
  insist(note&&noteTemplate(note)?.kind===(renewal?'progress':'evaluation'),renewal?'signed_progress_note_required':'signed_evaluation_required',409)
  insist(note.episode===(referral.episode_id??''),renewal?'progress_note_must_belong_to_referral_episode':'evaluation_must_belong_to_referral_episode',409)
  const plan=await one(db,`SELECT p.*,${filing('plan','p.id')} AS episode FROM bm_plans_of_care p WHERE p.id=? AND p.client_id=? AND p.author_id=?`,text(input.planId,'plan',100),referral.client_id,renewal?note.signing_therapist:note.author_id)
  insist(plan&&plan.episode===note.episode&&(renewal||plan.note_id===note.id),renewal?'signed_plan_from_the_progress_note_therapist_required':'signed_evaluation_plan_required',409)
  const measures=await rows(db,'SELECT kind,name,side,value,unit,sets,reps FROM bm_measures WHERE note_id=? ORDER BY recorded_at,id',note.id)
  const scores=measures.filter(m=>m.kind==='score')
  insist(scores.length,renewal?'record_outcome_scores_in_the_progress_note_before_signing':'record_outcome_scores_in_the_evaluation_before_signing',409)
  const addenda=await rows(db,'SELECT body,signer_name,written_at,sha256 FROM bm_note_addenda WHERE note_id=? ORDER BY written_at,id',note.id)
  const at=now(),key=id()
  const authorSignature=renewal?await one(db,`SELECT s.author_name,s.author_credentials,s.submitted_at,s.sha256
   FROM bm_notes n JOIN bm_note_submissions s ON s.note_id=n.id
   JOIN bm_note_reviews r ON r.submission_id=s.id WHERE n.id=? AND ${cosignedRevision}`,note.id):null
  const payload:Data={patient:referral.first_name+' '+referral.last_name,payer:referral.payer,payerId:referral.payer_id,member:referral.member_id,referralId:referral.id,preparedBy:who.email,...(renewal?{kind:'reauthorization',progressNote:note,...(authorSignature?{authorSignature}:{})}:{evaluation:note}),plan:{...plan,content:JSON.parse(plan.content)},scores,measures,addenda}
  // Store no physician sign-in token or other private link in the packet snapshot.
  delete payload.plan.sign_token_hash;delete payload.plan.sign_token_expires_at
  const serialized=JSON.stringify(payload),digest=await sha256(serialized),bytes=packet(payload)
  await commit(db,who,[clientGuard(db,who,referral.client_id),guard(db,'EXISTS(SELECT 1 FROM bm_retention_epoch WHERE id=1 AND version=?)',epoch),
   guard(db,'EXISTS(SELECT 1 FROM bm_referrals WHERE id=? AND version=?)',referral.id,referral.version),
   guard(db,'EXISTS(SELECT 1 FROM bm_policies WHERE id=? AND version=?)',referral.policy_id,referral.policy_version),
   stmt(db,'INSERT INTO bm_authorization_requests(id,client_id,referral_id,policy_id,episode_id,note_id,plan_id,payload,pdf,sha256,prepared_at,prepared_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',key,referral.client_id,referral.id,referral.policy_id,referral.episode_id,note.id,plan.id,serialized,bytes,digest,at,who.email),
   stmt(db,'INSERT INTO bm_note_releases(id,client_id,payer_id,purpose,reference,appointment_ids,payload,pdf,sha256,prepared_at,prepared_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',key,referral.client_id,referral.payer_id,'prior_authorization',referral.id,'[]',serialized,bytes,digest,at,who.email),
   audit(db,who,'insurance.authorization_request_prepared',referral.client_id,key)])
  return {id:key,sha256:digest,status:'prepared'}
 }
 const r=await requestFor(db,who,input.id)
 insist(input.sha256===r.sha256,'review_the_exact_authorization_request',409)
 insist(input.attest===true||input.attest==='on','confirm_the_recorded_external_work')
 const at=now()
 if(name==='insurance.authorization_request.submit'){
  const received=who.role==='owner'
   ? guard(db,"EXISTS(SELECT 1 FROM bm_audit WHERE subject_id=? AND actor_email=? AND action IN ('insurance.authorization_packet_downloaded','note_release.reviewed'))",r.id,who.email)
   : guard(db,"EXISTS(SELECT 1 FROM bm_note_release_approvals a JOIN bm_note_releases l ON l.id=a.release_id WHERE a.release_id=? AND a.sha256=? AND l.sha256=a.sha256 AND a.expires_at>?) AND NOT EXISTS(SELECT 1 FROM bm_note_release_revocations WHERE release_id=?) AND EXISTS(SELECT 1 FROM bm_audit WHERE subject_id=? AND actor_email=? AND action='note_release.downloaded')",r.id,r.sha256,at,r.id,r.id,who.email)
  const channel=text(input.channel,'submission_channel',30);insist(['availity','payer_portal'].includes(channel),'use_availity_or_the_payer_portal')
  const submittedOn=day(input.submittedOn,'submitted_on'),reference=text(input.reference,'submission_reference',160)
  insist(submittedOn<=at.slice(0,10),'submission_cannot_be_in_the_future')
  await commit(db,who,[requestGuard(db,r),received,guard(db,'NOT EXISTS(SELECT 1 FROM bm_authorization_submissions WHERE request_id=?)',r.id),stmt(db,'INSERT INTO bm_authorization_submissions(request_id,channel,submitted_on,reference,recorded_at,recorded_by) VALUES(?,?,?,?,?,?)',r.id,channel,submittedOn,reference,at,who.email),audit(db,who,'insurance.authorization_submission_recorded',r.client_id,r.id)])
  return {id:r.id,status:'submitted'}
 }
 insist(name==='insurance.authorization_request.decide','unknown_insurance_command',404)
 const submission=await one(db,'SELECT * FROM bm_authorization_submissions WHERE request_id=?',r.id)
 insist(submission,'record_submission_before_the_decision',409)
 const decision=text(input.decision,'decision',20);insist(['approved','denied'].includes(decision),'invalid_authorization_decision')
 const decidedOn=day(input.decidedOn,'decided_on'),reference=text(input.reference,'decision_reference',160),reason=text(input.reason,'decision_reason',1000)
 insist(decidedOn>=submission.submitted_on&&decidedOn<=at.slice(0,10),'invalid_decision_date',409)
 const write=decision==='approved'?await authorizationWrite(db,who,{...input,id:undefined,policyId:r.policy_id,episodeId:r.episode_id??''}):null
 await commit(db,who,[requestGuard(db,r),guard(db,'NOT EXISTS(SELECT 1 FROM bm_authorization_decisions WHERE request_id=?)',r.id),
  ...(r.episode_id?[guard(db,'EXISTS(SELECT 1 FROM bm_episodes WHERE id=? AND closed_at IS NULL)',r.episode_id)]:[guard(db,'NOT EXISTS(SELECT 1 FROM bm_episodes WHERE client_id=? AND closed_at IS NULL)',r.client_id)]),
  ...(write?.statements??[]),stmt(db,'INSERT INTO bm_authorization_decisions(request_id,decision,decided_on,reference,reason,authorization_id,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?,?)',r.id,decision,decidedOn,reference,reason,write?.id??null,at,who.email),audit(db,who,'insurance.authorization_decision_recorded',r.client_id,r.id)])
 return {id:r.id,status:decision,authorizationId:write?.id??null}
}

/** Preparation choices expose identifiers and signing dates, never clinical content. */
export async function authorizationPreparationFor(db:D1Database,who:Actor,clientId:string){
 if(who.role!=='owner'&&!biller(who))return []
 const choices=await rows(db,`SELECT n.id AS note_id,n.signed_at,p.id AS plan_id,p.created_at AS plan_signed_at FROM bm_notes n JOIN bm_plans_of_care p ON p.note_id=n.id AND p.client_id=n.client_id AND p.author_id=n.author_id WHERE n.client_id=? AND n.signed_at IS NOT NULL AND (json_extract(n.template_snapshot,'$.kind')='evaluation' OR n.template LIKE '%.evaluation') ORDER BY n.signed_at DESC,p.created_at DESC`,clientId)
 if(choices.length)await commit(db,who,[clientGuard(db,who,clientId),audit(db,who,'insurance.authorization_preparation_choices_read',clientId)])
 return choices
}

/** The case only shows signed, scored progress notes and matching plans from its own open episode. */
export async function reauthorizationPreparationFor(db:D1Database,who:Actor,referral:Data){
 if((who.role!=='owner'&&!biller(who))||!referral.policy_id||!referral.episode_id||referral.lost_at)return null
 const choices=await rows(db,`SELECT n.id AS note_id,n.signed_at,n.signer_name,p.id AS plan_id,p.created_at AS plan_signed_at
  FROM bm_episodes e JOIN bm_notes n ON n.client_id=e.client_id
  JOIN bm_plans_of_care p ON p.client_id=n.client_id AND p.author_id=${signingTherapist} AND ${filing('plan','p.id')}=e.id
  WHERE e.id=? AND e.client_id=? AND e.closed_at IS NULL AND ${noteEpisode}=e.id AND n.signed_at IS NOT NULL
    AND COALESCE(json_extract(n.template_snapshot,'$.kind'),CASE WHEN n.template LIKE '%.progress' THEN 'progress' END)='progress'
    AND ${hasScores} ORDER BY n.signed_at DESC,n.id,p.created_at DESC,p.id`,referral.episode_id,referral.client_id)
 if(choices.length)await commit(db,who,[clientGuard(db,who,referral.client_id),audit(db,who,'insurance.authorization_preparation_choices_read',referral.client_id,referral.id)])
 return choices
}

export async function authorizationRequestsFor(db:D1Database,who:Actor,clientId:string,referralId?:string){
 if(who.role!=='owner'&&!biller(who))return null
 const requests=await rows(db,`SELECT r.id,r.client_id,r.referral_id,r.policy_id,r.episode_id,r.note_id,r.plan_id,r.sha256,r.prepared_at,r.prepared_by,
  COALESCE(json_extract(r.payload,'$.kind'),'prior_authorization') AS kind,a.expires_at AS release_expires_at,v.revoked_at AS release_revoked_at,
  s.channel,s.submitted_on,s.reference AS submission_reference,s.recorded_by AS submitted_by,
  d.decision,d.decided_on,d.reference AS decision_reference,d.reason,d.authorization_id,d.recorded_by AS decided_by
  FROM bm_authorization_requests r LEFT JOIN bm_authorization_submissions s ON s.request_id=r.id LEFT JOIN bm_authorization_decisions d ON d.request_id=r.id
  LEFT JOIN bm_note_release_approvals a ON a.release_id=r.id AND a.sha256=r.sha256
  LEFT JOIN bm_note_release_revocations v ON v.release_id=r.id
  WHERE r.client_id=?${referralId?' AND r.referral_id=?':''} ORDER BY r.prepared_at DESC,r.id`,clientId,...(referralId?[referralId]:[]))
 if(requests.length)await commit(db,who,[clientGuard(db,who,clientId),audit(db,who,'insurance.authorization_requests_read',clientId)])
 return requests.map((r):Data=>({...r,status:r.decision??(r.submitted_on?'submitted':'prepared')}))
}
export async function authorizationRequestPdf(db:D1Database,who:Actor,key:string){
 allowed(who)
 const r=await requestFor(db,who,key)
 const release=await one(db,'SELECT sha256 FROM bm_note_releases WHERE id=? AND client_id=? AND purpose=?',r.id,r.client_id,'prior_authorization')
 if(release)insist(release.sha256===r.sha256,'authorization_packet_changed_prepare_a_new_release',409)
 else insist(who.role==='owner','owner_approval_required_for_note_release',403)
 const body=release?await releasePdf(db,who,r.id):new Uint8Array(r.pdf)
 await commit(db,who,[clientGuard(db,who,r.client_id),audit(db,who,'insurance.authorization_packet_downloaded',r.client_id,r.id)])
 return {filename:'authorization-request-'+r.id+'.pdf',contentType:'application/pdf',body}
}
