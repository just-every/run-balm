import {audit,commit,email,guard,id,insist,now,one,rows,stmt,text,type Actor,type Data} from '../domain/model'
import {insuranceActor,policyFor,clientGuard} from './access'
import {element} from './x12'
import type {ClaimSnapshot, ScrubError} from './types'

export type InjuryHold = 'report_required' | 'case_policy_mismatch'
export type InjuryAttachment = {
 caseId:string; kind:string; claimNumber:string; documentId:string; documentSha256:string; attachmentControl:string
}

export async function injuryCommand(db:D1Database,initial:Actor,name:string,input:Data){
 const who=await insuranceActor(db,initial,true);insist(who.role==='owner','injury_case_requires_owner',403)
 if(name==='insurance.injury.save'){
  const policy=await policyFor(db,who,input.policyId),kind=text(input.kind,'case_kind',30)
  insist(['workers_comp','auto_no_fault','personal_injury'].includes(kind),'invalid_injury_case_kind')
  const key=id(),claimNumber=text(input.claimNumber,'carrier_claim_number',50);element(claimNumber)
  await commit(db,who,[clientGuard(db,who,policy.client_id),guard(db,'EXISTS(SELECT 1 FROM bm_policies WHERE id=? AND client_id=? AND version=?)',policy.id,policy.client_id,policy.version),
   stmt(db,`INSERT INTO bm_injury_cases(id,client_id,policy_id,kind,claim_number,adjuster,adjuster_email,employer_attorney,billing_requirements,authorization_requirements,report_requirements,source,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,key,policy.client_id,policy.id,kind,claimNumber,text(input.adjuster,'adjuster',150),email(input.adjusterEmail,'adjuster_email'),text(input.employerAttorney,'employer_or_attorney',200),text(input.billingRequirements,'billing_requirements',2000),text(input.authorizationRequirements,'authorization_requirements',2000),text(input.reportRequirements,'report_requirements',2000),text(input.source,'carrier_instruction_source',1000),who.email,now()),audit(db,who,'insurance.injury_case_recorded',policy.client_id,key)])
  return {id:key,clientId:policy.client_id}
 }
 insist(name==='insurance.injury.attach','unknown_injury_command',404)
 const injury=await one(db,'SELECT * FROM bm_injury_cases WHERE id=?',text(input.id,'injury_case',100));insist(injury,'injury_case_not_found',404)
 const visit=await one(db,'SELECT id FROM bm_appointments WHERE id=? AND client_id=?',text(input.appointmentId,'appointment',100),injury.client_id)
 const report=await one(db,"SELECT id,sha256 FROM bm_chart_documents WHERE id=? AND client_id=? AND mime='application/pdf'",text(input.documentId,'progress_report',100),injury.client_id)
 insist(visit&&report,'injury_visit_and_report_must_belong_to_case_patient',409)
 insist(input.attest===true||input.attest==='on','confirm_carrier_report_requirements_and_original')
 const control=text(input.attachmentControl,'attachment_control',50);element(control)
 await commit(db,who,[clientGuard(db,who,injury.client_id),guard(db,'EXISTS(SELECT 1 FROM bm_appointments WHERE id=? AND client_id=?)',visit.id,injury.client_id),guard(db,'EXISTS(SELECT 1 FROM bm_chart_documents WHERE id=? AND client_id=? AND sha256=?)',report.id,injury.client_id,report.sha256),stmt(db,'INSERT INTO bm_injury_visits(appointment_id,case_id,document_id,attachment_control,approved_by,approved_at) VALUES(?,?,?,?,?,?)',visit.id,injury.id,report.id,control,who.email,now()),audit(db,who,'insurance.injury_report_linked',injury.client_id,injury.id)])
 return {id:injury.id,appointmentId:visit.id,documentId:report.id,transport:'unavailable',reason:'A BAA-backed carrier attachment channel is not configured; no report or claim has been sent.'}
}
const approvedReport = (claim: string) => `FROM bm_injury_visits v
 JOIN bm_injury_cases i ON i.id=v.case_id
 JOIN bm_chart_documents d ON d.id=v.document_id AND d.client_id=i.client_id AND d.mime='application/pdf'
 WHERE v.appointment_id=${claim}.appointment_id AND i.client_id=${claim}.client_id AND i.policy_id=${claim}.policy_id
 AND v.approved_by<>'' AND v.approved_at<>''`

// A case's existing report instructions apply to visits billed to its exact policy.
// The owner's visit link selects the case and its approved original.
export const injuryHoldSql = (claim: string) => `CASE
 WHEN EXISTS(SELECT 1 ${approvedReport(claim)}) THEN NULL
 WHEN EXISTS(SELECT 1 FROM bm_injury_cases i WHERE i.policy_id=${claim}.policy_id AND i.client_id=${claim}.client_id) THEN 'report_required'
 WHEN EXISTS(SELECT 1 FROM bm_injury_visits v WHERE v.appointment_id=${claim}.appointment_id) THEN 'case_policy_mismatch'
 END`

// A local original cannot be sent or downloaded again after a carrier case or
// visit link changes the injury facts represented in its bytes.
export const staleInjuryBatchSql = (batch: string) => `EXISTS(
 SELECT 1 FROM bm_claim_batch_items item JOIN bm_claims q ON q.id=item.claim_id
 WHERE item.batch_id=${batch}.id AND (
  ${injuryHoldSql('q')} IS NOT NULL OR (
   json_extract(q.snapshot,'$.injury') IS NULL AND EXISTS(SELECT 1 ${approvedReport('q')})
  )
 ))`

export function injuryBatchAvailable(db:D1Database,batch:Data) {
 return guard(db, `EXISTS(SELECT 1 FROM bm_claim_batches b WHERE b.id=? AND b.version=? AND b.withdrawn_at IS NULL
  AND (b.status NOT IN ('prepared','exported') OR NOT ${staleInjuryBatchSql('b')}))`,batch.id,batch.version)
}

const claimScope = '(SELECT ? AS appointment_id, ? AS policy_id, ? AS client_id) q'

export async function injuryFacts(db:D1Database,appointmentId:string,policyId:string,clientId:string) {
 const result = (await one(db, `SELECT (
  SELECT json_object('caseId',i.id,'kind',i.kind,'claimNumber',i.claim_number,'documentId',v.document_id,
   'documentSha256',d.sha256,'attachmentControl',v.attachment_control) ${approvedReport('q')}) AS report,
  ${injuryHoldSql('q')} AS hold FROM ${claimScope}`, appointmentId, policyId, clientId))!
 return {
  injury: result.report ? JSON.parse(result.report) as InjuryAttachment : undefined,
  injuryHold: (result.hold ?? undefined) as InjuryHold | undefined
 }
}

export function injuryError(hold: InjuryHold | undefined): ScrubError | undefined {
 if (hold === 'report_required') return {code:'injury_report_required',field:'injury.report',message:'Carrier progress report required. The owner must approve and link the patient’s report to this visit before export.'}
 if (hold === 'case_policy_mismatch') return {code:'injury_case_carrier_does_not_match_policy',field:'injury.report',message:'The approved injury report belongs to a case for a different policy. Review the visit’s claim policy with the owner.'}
}

export function injuryGuard(db:D1Database,claim:Data,snapshot:Pick<ClaimSnapshot,'injury'|'injuryHold'>) {
 const scope = [claim.appointment_id, claim.policy_id, claim.client_id]
 const report = snapshot.injury
 return report
  ? guard(db, `EXISTS(SELECT 1 FROM ${claimScope} WHERE EXISTS(SELECT 1 ${approvedReport('q')}
     AND i.id=? AND v.document_id=? AND v.attachment_control=? AND d.sha256=?))`,
     ...scope, report.caseId, report.documentId, report.attachmentControl, report.documentSha256)
  : guard(db, `EXISTS(SELECT 1 FROM ${claimScope} WHERE COALESCE(${injuryHoldSql('q')},'')=?
     AND NOT EXISTS(SELECT 1 ${approvedReport('q')}))`, ...scope, snapshot.injuryHold ?? '')
}

const caseSelect = `SELECT c.*,p.first_name||' '||p.last_name AS patient,y.name AS payer FROM bm_injury_cases c
 JOIN bm_clients p ON p.id=c.client_id JOIN bm_policies o ON o.id=c.policy_id JOIN bm_payers y ON y.id=o.payer_id`

export async function injuryState(db:D1Database,who:Actor,includePolicies:boolean){
 if(who.role!=='owner')return {injuryCases:null,injuryPolicies:[]}
 const [cases,policies] = await Promise.all([
  rows(db,`${caseSelect} WHERE p.erased_at IS NULL ORDER BY c.created_at,c.id`),
  includePolicies?rows(db,`SELECT o.id,o.client_id,o.plan_name,o.starts_on,o.ends_on,p.first_name||' '||p.last_name AS patient,y.name AS payer
   FROM bm_policies o JOIN bm_clients p ON p.id=o.client_id JOIN bm_payers y ON y.id=o.payer_id
   WHERE p.erased_at IS NULL ORDER BY p.last_name,p.first_name,y.name,o.starts_on DESC,o.id`):[]
 ])
 const reads = [
  ...Array.from(new Set(policies.map(p=>p.client_id)),clientId=>({clientId,action:'insurance.injury_policies_read'})),
  ...cases.map(c=>({clientId:c.client_id,caseId:c.id,action:'insurance.injury_cases_read'}))
 ]
 if (reads.length) {
  const scope = JSON.stringify(reads), clientId = "json_extract(r.value,'$.clientId')"
  await commit(db,who,[
   guard(db,`NOT EXISTS(SELECT 1 FROM json_each(?) r LEFT JOIN bm_clients p ON p.id=${clientId} WHERE p.id IS NULL OR p.erased_at IS NOT NULL)`,scope),
   stmt(db,`INSERT INTO bm_audit(at,actor_email,actor_role,action,client_id,subject_id,detail)
     SELECT ?,?,?,json_extract(r.value,'$.action'),${clientId},json_extract(r.value,'$.caseId'),'' FROM json_each(?) r`,now(),who.email,who.role,scope)
  ])
 }
 return {injuryCases:cases,injuryPolicies:policies}
}

export async function injuryFile(db:D1Database,who:Actor,clientId:string) {
 if(who.role!=='owner')return null
 const cases = await rows(db,`${caseSelect} WHERE c.client_id=? AND p.erased_at IS NULL ORDER BY c.created_at,c.id`,clientId)
 if(!cases.length)return null
 const [reports,links] = await Promise.all([
  rows(db,"SELECT id,title,document_date FROM bm_chart_documents WHERE client_id=? AND mime='application/pdf' ORDER BY document_date DESC,id",clientId),
  rows(db,'SELECT v.appointment_id,v.case_id FROM bm_injury_visits v JOIN bm_appointments a ON a.id=v.appointment_id WHERE a.client_id=?',clientId)
 ])
 await commit(db,who,[clientGuard(db,who,clientId),audit(db,who,'insurance.injury_report_options_read',clientId)])
 return {cases,reports,links}
}
