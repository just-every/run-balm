import {matchMigrated,runoutPosting,unresolvedRemittance} from './runout'
import { audit, commit, guard, id, insist, now, one, rows, sha256, stmt, text, type Actor, type Data } from '../domain/model'
import { payerAuthority } from './manual-payers'
import { remitIdentity, remitPrior } from './cob-remittance'
import { adjudicationStatements, crossoverTarget, stageForClaim } from './cob-stages'
import { adjustmentLabel, remarkLabel, denialNextStep } from './codes'
import { clientGuard } from './access'
import { parseRemittance, type RemitClaim } from './remittance-parser'

const postableStatuses=['batched','exported','submitted','accepted','rejected','denied']
type RemittanceSource={id:string;payerId:string;trace:string}

export async function importRemittance(db:D1Database,who:Actor,input:Data) {
  const payerId=text(input.payerId,'payer',100),parsed=parseRemittance(input.x12),hash=await sha256(parsed.body)
  const payer=await one(db,'SELECT payer_id,name FROM bm_payers WHERE id=?',payerId)
  insist(payer&&parsed.payerCodes.every(code=>code===payer.payer_id),'remittance_payer_does_not_match')
  const duplicate=await one(db,'SELECT id,payer_id FROM bm_insurance_imports WHERE sha256=?',hash)
  if(duplicate){insist(duplicate.payer_id===payerId,'remittance_payer_does_not_match');return {id:duplicate.id,duplicate:true}}
  insist(!await one(db,"SELECT id FROM bm_insurance_imports WHERE kind='835' AND payer_id=? AND trace=?",payerId,parsed.trace),'remittance_trace_already_imported_with_different_content',409)
  const key=id(),at=now(),statements:D1PreparedStatement[]=[payerAuthority(db,who),stmt(db,"INSERT INTO bm_insurance_imports(id,kind,sha256,trace,payer_id,amount_cents,imported_by,imported_at) VALUES(?,'835',?,?,?,?,?,?)",key,hash,parsed.trace,payerId,parsed.amountCents,who.email,at)]
  const source={id:key,payerId,trace:parsed.trace},outcomes=[]
  for(const raw of parsed.claims) {
    let r=raw
    const native=await one(db,'SELECT id FROM bm_claims WHERE id=?',r.id)
    const paper=!native && /^[0-9a-f]{14}$/i.test(r.id)
      ? await one(db,`SELECT MIN(claim_id) AS id, COUNT(DISTINCT claim_id) AS matches FROM bm_claim_events
        WHERE kind='primary_paper_mailed' AND json_extract(detail,'$.control')=?`,r.id.toUpperCase()) : null
    insist(!paper||paper.matches<=1,'ambiguous_paper_claim_account_number',409)
    if(paper?.id)r={...r,id:paper.id}
    else if(!native){
      insist(who.role==='owner','unmatched_remittance_requires_owner_review',403)
      // Without a claim ID or payer code, the ERA's payer name is the only source evidence.
      insist(parsed.payerCodes.length||parsed.payerName.trim().toLowerCase()===payer.name.trim().toLowerCase(),'remittance_payer_does_not_match')
      const migrated=await matchMigrated(db,payerId,r)
      if(migrated?.native_claim_id)r={...r,id:migrated.native_claim_id}
      else {
       if(migrated){const posting=runoutPosting(db,who,migrated,r,key);statements.push(...posting.statements);outcomes.push(posting.outcome)}
       else {
         const suspenseId=id(),detail=JSON.stringify({...r,payeeNpis:parsed.payeeNpis})
         statements.push(stmt(db,'INSERT INTO bm_remittance_suspense(id,import_id,payer_id,patient_control,paid_cents,detail,reason,created_at) VALUES(?,?,?,?,?,?,?,?)',suspenseId,key,payerId,r.id,r.paidCents,detail,'No unique claim match; payment held in suspense',at),audit(db,who,'insurance.remittance_held_in_suspense',null,suspenseId))
         outcomes.push({id:suspenseId,suspense:true,paidCents:r.paidCents})
       }
       continue
      }
    }
    const posting=await nativePosting(db,who,r,source,at,r.id)
    statements.push(...posting.statements)
    outcomes.push(posting.outcome)
  }
  statements.push(stmt(db,'INSERT INTO bm_runout_deposits(import_id,native_cents) VALUES(?,?)',key,outcomes.filter(o=>!('migrated' in o)&&!('suspense' in o)).reduce((sum,o)=>sum+o.paidCents,0)))
  await commit(db,who,statements)
  return {id:key,depositCents:parsed.amountCents,claims:outcomes,duplicate:false}
}

// The held patient must identify a single active clinic record. Amount and date
// narrow the claims for that patient and never substitute for patient identity.
const heldPatientMatch=`p.erased_at IS NULL AND p.first_name<>'' AND p.last_name<>''
  AND lower(trim(p.first_name))=lower(trim(json_extract(q.detail,'$.patient.first')))
  AND lower(trim(p.last_name))=lower(trim(json_extract(q.detail,'$.patient.last')))
  AND NOT EXISTS(SELECT 1 FROM bm_clients other WHERE other.id<>p.id AND other.erased_at IS NULL
    AND lower(trim(other.first_name))=lower(trim(p.first_name)) AND lower(trim(other.last_name))=lower(trim(p.last_name)))
  AND (json_extract(q.detail,'$.subscriberMemberId') IS NULL
    OR upper(trim(json_extract(q.detail,'$.subscriberMemberId')))=json_extract(c.snapshot,'$.subscriber.memberId'))
  AND (json_extract(q.detail,'$.patient.memberId') IS NULL OR json_extract(c.snapshot,'$.subscriber.relationship')<>'18'
    OR upper(trim(json_extract(q.detail,'$.patient.memberId')))=json_extract(c.snapshot,'$.subscriber.memberId'))`
const heldVisitMatch=`c.service_date=json_extract(q.detail,'$.serviceDate')
  AND c.amount_cents=json_extract(q.detail,'$.chargeCents')
  AND NOT EXISTS(SELECT 1 FROM json_each(q.detail,'$.serviceDates') service_date WHERE service_date.value<>c.service_date)`
const heldPayerMatch=`EXISTS(SELECT 1 FROM bm_policies policy
    WHERE policy.id=c.policy_id AND policy.client_id=c.client_id AND policy.payer_id=q.payer_id)
  AND json_extract(c.snapshot,'$.payer.id')=q.payer_id`
const heldPayeeMatch=`NOT EXISTS(SELECT 1 FROM json_each(q.detail,'$.payeeNpis') payee
  WHERE payee.value IS NOT json_extract(c.snapshot,'$.billing.npi'))`

export async function remittanceReview(db:D1Database,who:Actor) {
  if(who.role!=='owner')return null
  const held=await rows(db,`SELECT q.id,q.detail,q.paid_cents,q.patient_control,q.reason,y.name AS payer,
    i.trace,i.amount_cents AS deposit_cents
    FROM bm_remittance_suspense q JOIN bm_insurance_imports i ON i.id=q.import_id AND i.kind='835'
    JOIN bm_payers y ON y.id=q.payer_id WHERE ${unresolvedRemittance} ORDER BY q.created_at,q.id`)
  if(!held.length)return []
  const candidates=await rows(db,`SELECT q.id AS suspense_id,c.id,c.client_id,c.payer_control,c.status
    FROM bm_remittance_suspense q JOIN bm_claims c ON ${heldVisitMatch}
    JOIN bm_clients p ON p.id=c.client_id
    JOIN bm_invoices invoice ON invoice.id=c.invoice_id AND invoice.status='approved'
    WHERE q.import_id IS NOT NULL AND ${unresolvedRemittance} AND ${heldPatientMatch}
      AND ${heldPayerMatch} AND ${heldPayeeMatch}
      AND c.status IN (${postableStatuses.map(()=>'?').join(',')}) ORDER BY c.created_at,c.id`,...postableStatuses)
  const bySuspense=new Map<string,Data[]>()
  for(const candidate of candidates){
    const matches=bySuspense.get(candidate.suspense_id)??[]
    matches.push(candidate)
    bySuspense.set(candidate.suspense_id,matches)
  }
  await commit(db,who,[audit(db,who,'insurance.remittance_review_read',null)])
  return held.map(({detail,...item})=>{
    const r=JSON.parse(detail) as RemitClaim
    return {...item,patient:r.patient&&{first:r.patient.first,last:r.patient.last},
      serviceDate:r.serviceDate,serviceDates:r.serviceDates,chargeCents:r.chargeCents,patientResponsibilityCents:r.prCents,
      payerControl:r.control,candidates:bySuspense.get(item.id)??[]}
  })
}

export async function resolveRemittance(db:D1Database,who:Actor,input:Data) {
  insist(who.role==='owner','remittance_resolution_requires_owner',403)
  insist(input.attest===true||input.attest==='on','confirm_matching_original_remittance')
  const key=text(input.id,'suspense',100),claimId=text(input.claimId,'claim',100)
  const held=await one(db,`SELECT q.*,i.trace FROM bm_remittance_suspense q
    JOIN bm_insurance_imports i ON i.id=q.import_id AND i.kind='835' AND i.payer_id=q.payer_id
    WHERE q.id=? AND ${unresolvedRemittance}`,key)
  insist(held,'unmatched_remittance_not_open',409)
  const r=JSON.parse(held.detail) as RemitClaim,at=now()
  const matchFrom=`FROM bm_remittance_suspense q JOIN bm_claims c ON c.id=?
    JOIN bm_clients p ON p.id=c.client_id WHERE q.id=? AND ${unresolvedRemittance}`
  insist(await one(db,`SELECT 1 ${matchFrom} AND ${heldPatientMatch}`,claimId,key),'remittance_claim_patient_does_not_match',409)
  insist(await one(db,`SELECT 1 ${matchFrom} AND ${heldVisitMatch}`,claimId,key),'remittance_claim_service_or_charge_does_not_match',409)
  insist(await one(db,`SELECT 1 ${matchFrom} AND ${heldPayerMatch}`,claimId,key),'remittance_claim_payer_does_not_match')
  insist(await one(db,`SELECT 1 ${matchFrom} AND ${heldPayeeMatch}`,claimId,key),'remittance_claim_payee_does_not_match')
  const posting=await nativePosting(db,who,r,{id:held.import_id,payerId:held.payer_id,trace:held.trace},at,claimId)
  await commit(db,who,[
    guard(db,`EXISTS(SELECT 1 ${matchFrom} AND ${heldPatientMatch} AND ${heldVisitMatch} AND ${heldPayerMatch} AND ${heldPayeeMatch})`,claimId,key),
    ...posting.statements,
    stmt(db,'UPDATE bm_remittance_suspense AS q SET resolved_native_claim=? WHERE q.id=? AND '+unresolvedRemittance,claimId,key),
    guard(db,'changes()=1'),
    stmt(db,'UPDATE bm_runout_deposits SET native_cents=native_cents+? WHERE import_id=?',held.paid_cents,held.import_id),
    guard(db,'changes()=1'),
    guard(db,`EXISTS(SELECT 1 FROM bm_runout_deposits d JOIN bm_insurance_imports i ON i.id=d.import_id
      WHERE d.import_id=? AND i.amount_cents=d.native_cents
        +(SELECT COALESCE(SUM(paid_cents),0) FROM bm_runout_postings WHERE import_id=d.import_id)
        +(SELECT COALESCE(SUM(q.paid_cents),0) FROM bm_remittance_suspense q WHERE q.import_id=d.import_id AND ${unresolvedRemittance}))`,held.import_id),
    audit(db,who,'insurance.remittance_suspense_resolved',posting.clientId,key),
  ])
  return {id:key,importId:held.import_id,claim:posting.outcome,resolved:true}
}

async function nativePosting(db:D1Database,who:Actor,r:RemitClaim,source:RemittanceSource,at:string,claimId:string) {
  const {claim,facts,crossover}=await remitIdentity(db,who,{...r,id:claimId},source.payerId)
  const stage=await stageForClaim(db,claim),forwarded=await crossoverTarget(db,claim,r.crossedTo)
  const prior=await remitPrior(db,claim,facts,r,source.id)
  insist(crossover||postableStatuses.includes(claim.status),'remittance_claim_state_invalid',409)
  insist(r.chargeCents===claim.amount_cents,'remittance_charge_does_not_match_claim')
  if(r.lines.length)for(const l of r.lines)insist(facts.lines.some(f=>f.code===l.code),'remittance_procedure_does_not_match_claim')
  const co=r.adjustments.filter(a=>a.group==='CO').reduce((sum,a)=>sum+a.amountCents,0)
  const denialAdjustments=r.adjustments.filter(a=>a.group==='CO'&&!['45','253'].includes(a.reason))
  const status=r.status==='4'?'denied':denialAdjustments.length?'partial':'paid'
  // An adjudication denial stays receivable for correction/appeal. Contractual
  // reductions on paid claims settle the invoice; PR remains for the patient.
  let writeoff=r.status==='4'?0:co
  const open=await one(db,`SELECT i.amount_cents-(SELECT COALESCE(SUM(amount_cents),0) FROM bm_invoice_payments WHERE invoice_id=i.id)-(SELECT COALESCE(SUM(amount_cents),0) FROM bm_invoice_adjustments WHERE invoice_id=i.id) AS cents FROM bm_invoices i WHERE i.id=? AND i.status='approved'`,claim.invoice_id)
  if(stage&&stage.priority>1&&open){
    writeoff=r.status==='4'?0:Math.min(co,Math.max(0,Number(open.cents)-r.paidCents-r.prCents))
    insist(status!=='paid'||Number(open.cents)-r.paidCents-writeoff===r.prCents,'secondary_EOB_does_not_reconcile_remaining_invoice_responsibility',409)
  }
  insist(stage?.priority!==1||!r.adjustments.some(a=>a.group==='OA'||a.group==='PI'),'primary_remittance_adjustment_group_not_supported')
  insist(open&&r.paidCents+writeoff<=open.cents,'remittance_would_overpost_invoice_import_nothing',409)
  const errors=status==='denied'||status==='partial'?r.adjustments.filter(a=>a.group==='CO').map(a=>({code:'carc_'+a.reason,field:'claim',message:`${adjustmentLabel(a.group,a.reason)}. ${r.remarks.map(remarkLabel).join('; ')} ${denialNextStep(a.reason)}`})):[]
  const statements=[
    clientGuard(db,who,claim.client_id),
    ...adjudicationStatements(db,claim,prior,id(),at,status==='denied'||status==='partial',forwarded),
    ...(!crossover?[
    // This row projects the current result; immutable adjudications and events above retain every original.
    stmt(db,'INSERT INTO bm_remittance_claims(import_id,claim_id,paid_cents,co_cents,pr_cents,payer_control,adjustments) VALUES(?,?,?,?,?,?,?) ON CONFLICT(claim_id) DO UPDATE SET import_id=excluded.import_id,paid_cents=excluded.paid_cents,co_cents=excluded.co_cents,pr_cents=excluded.pr_cents,payer_control=excluded.payer_control,adjustments=excluded.adjustments',source.id,claim.id,r.paidCents,co,r.prCents,r.control,JSON.stringify({adjustments:r.adjustments,remarks:r.remarks,lines:r.lines}))]:[]),
    // Keep the original deposit reference and record cash and adjustments on the posting day.
    ...(r.paidCents?[stmt(db,'INSERT INTO bm_payments(id,invoice_id,amount_cents,reference,recorded_by,recorded_at) VALUES(?,?,?,?,?,?)',id(),claim.invoice_id,r.paidCents,`era:${source.payerId}:${source.trace}:${claim.id}`,who.email,at)]:[]),
    ...(writeoff?[stmt(db,'INSERT INTO bm_insurance_adjustments(id,invoice_id,amount_cents,reason,remittance_id,recorded_by,recorded_at) VALUES(?,?,?,?,?,?,?)',id(),claim.invoice_id,writeoff,r.adjustments.filter(a=>a.group==='CO').map(a=>adjustmentLabel(a.group,a.reason)).join('; '),source.id,who.email,at)]:[]),
    guard(db,`(SELECT COALESCE(SUM(amount_cents),0) FROM bm_invoice_payments WHERE invoice_id=?)+(SELECT COALESCE(SUM(amount_cents),0) FROM bm_invoice_adjustments WHERE invoice_id=?)<=(SELECT amount_cents FROM bm_invoices WHERE id=? AND status='approved')`,claim.invoice_id,claim.invoice_id,claim.invoice_id),
    ...(!crossover?[stmt(db,'UPDATE bm_claims SET status=?,errors=?,payer_control=?,updated_at=?,version=version+1 WHERE id=? AND version=?',status,JSON.stringify(errors),r.control,at,claim.id,claim.version),guard(db,'changes()=1')]:[]),
    stmt(db,'INSERT INTO bm_claim_events(id,claim_id,kind,detail,created_at) VALUES(?,?,?,?,?)',id(),claim.id,'835',JSON.stringify(r),at),audit(db,who,'insurance.remittance_posted',claim.client_id,claim.id)]
  return {statements,clientId:claim.client_id,outcome:{id:claim.id,policyId:claim.policy_id,crossover,forwardedTo:forwarded?.policy_id??null,status,paidCents:r.paidCents,adjustmentCents:writeoff,patientResponsibilityCents:r.prCents,errors}}
}
