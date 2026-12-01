import { financeMonth, payoutCommand, preparePayouts } from './payout-reconciliation'
import { audit, commit, day, guard, human, id, insist, integer, now, one, rows, sha256, stmt, text, type Actor, type Data } from '../domain/model'
import { clientVisible } from '../domain/clients'
import { clientGuard } from '../insurance/access'
import { requireScope } from '../portal/integrations'

function owner(who: Actor) { human(who); insist(who.role==='owner','only_the_owner_reviews_finance',403) }

async function recordEftOriginal(db: D1Database, who: Actor, input: Data) {
  insist(input.confirm === true, 'confirm_owner_reviewed_eft_original')
  const payerId = text(input.payerId, 'payer', 100)
  const kind = text(input.kind, 'eft_original_kind', 10)
  insist(kind === 'deposit' || kind === 'accounting', 'invalid_eft_original_kind')
  insist(await one(db, 'SELECT id FROM bm_payers WHERE id=?', payerId), 'payer_not_found', 404)
  const reference = text(input.reference, 'eft_original_reference', 120)
  const trace = text(input.trace, 'eft_trace', 120)
  const amount = integer(input.amountCents, 'amount', 1, 100_000_000)
  const date = day(input.occurredOn, 'date')
  const evidence = text(input.evidence, 'source_evidence', 500)
  const identity = [payerId, kind, reference]
  await commit(db, who, [
    stmt(db, `INSERT INTO bm_finance_eft_originals(id,payer_id,kind,reference,trace,amount_cents,occurred_on,evidence,recorded_by,recorded_at)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(payer_id,kind,reference) DO NOTHING`,
      id(), ...identity, trace, amount, date, evidence, who.email, now()),
    guard(db, `EXISTS(SELECT 1 FROM bm_finance_eft_originals
      WHERE payer_id=? AND kind=? AND reference=? AND trace=? AND amount_cents=? AND occurred_on=? AND evidence=?)`,
      ...identity, trace, amount, date, evidence),
    audit(db, who, 'finance.eft_original_submitted', null, payerId, kind)
  ])
  const original = await one<{id: string}>(db, 'SELECT id FROM bm_finance_eft_originals WHERE payer_id=? AND kind=? AND reference=?', ...identity)
  return { id: original!.id, recordedOnly: true }
}

type EftOriginal = { id: string; reference: string; kind: 'deposit' | 'accounting'; amountCents: number; occurredOn: string; evidence: string }
type EftClaim = { id: string; clientId: string; kind: 'native' | 'migrated'; payerControl: string; paidCents: number }
type EftTrace = {
  payerId: string; payerName: string; trace: string; originals: string; claims: string
  eraId: string | null; eraCents: number | null; paymentOn: string | null; paymentMethod: string | null; importedAt: string | null; hasSuspense: number
}

export async function payerEftView(db: D1Database, who: Actor, inputMonth: unknown) {
  owner(who)
  const month = financeMonth(inputMonth)
  // Only the deposit determines the reporting month. All originals for the same
  // payer and trace participate so a competing original cannot silently win.
  const traces = await rows<EftTrace>(db, `
    WITH monthly_traces AS (
      SELECT DISTINCT payer_id,trace FROM bm_finance_eft_originals
      WHERE kind='deposit' AND occurred_on BETWEEN ? AND ?
    )
    SELECT p.id AS payerId,p.name AS payerName,t.trace,
      m.id AS eraId,m.amount_cents AS eraCents,m.payment_on AS paymentOn,m.payment_method AS paymentMethod,m.imported_at AS importedAt,
      EXISTS(SELECT 1 FROM bm_remittance_suspense s WHERE s.import_id=m.id AND s.resolved_claim IS NULL) AS hasSuspense,
      (SELECT json_group_array(json_object('id',o.id,'reference',o.reference,'kind',o.kind,'amountCents',o.amount_cents,
        'occurredOn',o.occurred_on,'evidence',o.evidence) ORDER BY o.occurred_on,o.reference)
       FROM bm_finance_eft_originals o WHERE o.payer_id=t.payer_id AND o.trace=t.trace) AS originals,
      (SELECT json_group_array(json_object('id',r.claim_id,'clientId',r.client_id,'kind',r.kind,
        'payerControl',r.payer_control,'paidCents',r.paid_cents) ORDER BY r.kind,r.claim_id,r.payer_control,r.paid_cents)
       FROM (
         SELECT a.claim_id,c.client_id,'native' AS kind,a.payer_control,a.paid_cents
         FROM bm_cob_adjudications a JOIN bm_claims c ON c.id=a.claim_id
         WHERE a.source_kind='835' AND a.source_id=m.id
         UNION ALL
         SELECT r.claim_id,c.client_id,'native',r.payer_control,r.paid_cents
         FROM bm_remittance_claims r JOIN bm_claims c ON c.id=r.claim_id WHERE r.import_id=m.id
         AND NOT EXISTS(SELECT 1 FROM bm_cob_adjudications a WHERE a.source_kind='835' AND a.source_id=m.id AND a.claim_id=r.claim_id)
         UNION ALL
         SELECT c.id,c.client_id,'migrated',COALESCE(json_extract(r.detail,'$.control'),''),r.paid_cents
         FROM bm_runout_postings r JOIN bm_migrated_claims c ON c.id=r.migrated_id
         WHERE r.import_id=m.id AND c.payer_id=t.payer_id
       ) r JOIN bm_clients cl ON cl.id=r.client_id WHERE cl.erased_at IS NULL) AS claims
    FROM monthly_traces t JOIN bm_payers p ON p.id=t.payer_id
    LEFT JOIN bm_insurance_imports m ON m.kind='835' AND m.payer_id=t.payer_id AND m.trace=t.trace
    ORDER BY p.name,t.trace,t.payer_id`, month+'-01', month+'-31')
  const comparisons = traces.flatMap(row => {
    const originals = JSON.parse(row.originals) as EftOriginal[]
    const claims = JSON.parse(row.claims) as EftClaim[]
    const deposits = originals.filter(original => original.kind === 'deposit')
    const accounting = originals.filter(original => original.kind === 'accounting')
    const era = row.eraId && row.eraCents !== null
      ? { id: row.eraId, amountCents: row.eraCents, paymentOn: row.paymentOn, paymentMethod: row.paymentMethod, importedAt: row.importedAt, claims }
      : null
    return deposits.filter(deposit => deposit.occurredOn.startsWith(month+'-')).map(deposit => {
      const explanations: string[] = []
      if (deposits.length > 1 || accounting.length > 1) {
        explanations.push('Ambiguous payer trace: '+deposits.length+' recorded deposits and '+accounting.length+' accounting originals share it.')
      }
      if (!era) explanations.push('No imported ERA for this payer and trace.')
      else {
        if (!era.paymentMethod) {
          explanations.push('The ERA payment method is unknown. Reimport the original 835 to recover it.')
        } else if (!['ACH', 'FWT'].includes(era.paymentMethod)) {
          explanations.push('The ERA payment method does not identify an EFT.')
        }
        if (era.amountCents !== deposit.amountCents) explanations.push('Deposit less ERA: '+(deposit.amountCents-era.amountCents)+' cents.')
        if (row.hasSuspense || !claims.length || claims.reduce((sum, claim) => sum + claim.paidCents, 0) !== era.amountCents) {
          explanations.push('The listed claims do not account for the full ERA or an ERA claim is still in suspense.')
        }
      }
      if (!accounting.length) explanations.push('No accounting original for this payer and trace.')
      if (accounting.length === 1 && accounting[0].amountCents !== deposit.amountCents) {
        explanations.push('Deposit less accounting: '+(deposit.amountCents-accounting[0].amountCents)+' cents.')
      }
      return { payerId: row.payerId, payerName: row.payerName, trace: row.trace, deposit, era, accounting,
        competingDeposits: deposits.filter(other => other.id !== deposit.id),
        status: explanations.length ? 'owner_review_required' : 'recorded_amounts_agree', explanations }
    })
  })
  const totals = comparisons.reduce((total, comparison) => {
    total.recordedDepositCents += comparison.deposit.amountCents
    if (comparison.status === 'recorded_amounts_agree') total.matchedDepositCents += comparison.deposit.amountCents
    return total
  }, { recordedDepositCents: 0, matchedDepositCents: 0 })
  const payers = await rows<{id: string; name: string}>(db, 'SELECT id,name FROM bm_payers ORDER BY name,id')
  const clients = new Set(comparisons.flatMap(comparison => comparison.era?.claims.map(claim => claim.clientId) ?? []))
  await commit(db, who, [
    ...[...clients].flatMap(clientId => [
      clientGuard(db, who, clientId),
      audit(db, who, 'finance.eft_claims_read', clientId)
    ]),
    audit(db, who, 'finance.eft_comparisons_read', null, null, month)
  ])
  return { month, comparisons, totals, payers }
}

export async function reconciliationCommand(db: D1Database,who: Actor,name: string,input: Data) {
  if(name.startsWith('finance.payout.')) return payoutCommand(db,who,name,input)
  if(name==='finance.reconcile.prepare') {
    if(who.role==='agent')requireScope(who,'finance.reconcile.prepare');else owner(who)
    const month=financeMonth(input.month)
    const observations=await rows(db,'SELECT o.* FROM bm_finance_observations o JOIN bm_clients c ON c.id=o.client_id WHERE c.erased_at IS NULL AND substr(o.occurred_on,1,7)=? ORDER BY o.id',month)
    const sources=await rows(db,'SELECT s.* FROM bm_finance_sources s JOIN bm_clients c ON c.id=s.client_id WHERE c.erased_at IS NULL AND substr(s.occurred_on,1,7)=? ORDER BY s.id',month)
    // Each recorded amount appears once. Matching is an explanation, never execution authority.
    const matching: Data[]=[]
    const groups=new Map<string,Data[]>()
    for(const source of [...observations,...sources]) {
      const key=JSON.stringify([source.client_id,source.source_reference])
      groups.set(key,[...(groups.get(key)??[]),source])
    }
    for(const group of groups.values()) {
      const sum=(kind:string)=>group.filter(x=>x.kind===kind).reduce((total,x)=>total+Number(x.amount_cents),0)
      const card=sum('card'),charge=sum('charge'),accounting=sum('accounting'),payout=sum('payout')
      const fees=group.filter(x=>x.kind==='payout').reduce((total,x)=>total+Number(x.fee_cents),0)
      const present=(kind:string)=>group.some(x=>x.kind===kind)
      for(const source of group) {
        const gaps:string[]=[]
        if(present('eft')&&present('card'))gaps.push('Mixed EFT and card originals require owner review.')
        if(source.kind==='eft'||source.kind==='accounting'&&present('eft')&&!present('card')) {
          for(const eft of group.filter(x=>x.kind==='eft')) {
          const era=await one(db,"SELECT m.id FROM bm_insurance_imports m JOIN bm_remittance_claims r ON r.import_id=m.id JOIN bm_claims c ON c.id=r.claim_id WHERE m.kind='835' AND m.trace=? AND m.amount_cents=? AND c.client_id=?",eft.source_reference,eft.amount_cents,eft.client_id)
          if(!era)gaps.push('No ERA with the recorded trace, full deposit amount and patient association for '+eft.reference+'.')
          }
          if(!present('accounting'))gaps.push('No owner-recorded accounting original for this EFT trace.')
          else if(accounting!==sum('eft'))gaps.push('Recorded accounting differs from recorded EFT amounts by '+(sum('eft')-accounting)+' cents.')
        } else {
          if(!present('card'))gaps.push('No recorded card settlement for this original reference.')
          if(!present('charge'))gaps.push('No owner-recorded charge original.')
          else if(charge!==card)gaps.push('Recorded charge differs from recorded settlements by '+(card-charge)+' cents.')
          if(!present('payout'))gaps.push('No owner-recorded allocated payout original.')
          else if(payout+fees!==card)gaps.push('Recorded payout plus fees differs from recorded settlements by '+(card-payout-fees)+' cents.')
          if(!present('accounting'))gaps.push('No owner-recorded accounting original.')
          else if(accounting!==card)gaps.push('Recorded accounting differs from recorded settlements by '+(card-accounting)+' cents.')
        }
        matching.push({id:source.id,kind:source.kind,amountCents:source.amount_cents,feeCents:source.fee_cents??0,
          reference:source.reference,sourceReference:source.source_reference,clientId:source.client_id,
          status:gaps.length?'unmatched':'recorded_amounts_agree',explanations:gaps.length?gaps:['Owner-recorded amounts agree; no provider verification or execution authority.'],
          citations:group.map(x=>({id:x.id,reference:x.reference,evidence:x.evidence})),
          totals:{cardCents:card,chargeCents:charge,payoutCents:payout,feeCents:fees,accountingCents:accounting}})
      }
    }
    const findings: Data[]=[]
    for(const o of observations) {
      if(o.kind==='eft'){
        // A trace without its original ERA is unresolved, never a paid claim.
        const found=await one(db,"SELECT m.id FROM bm_insurance_imports m JOIN bm_remittance_claims r ON r.import_id=m.id JOIN bm_claims c ON c.id=r.claim_id WHERE m.kind='835' AND m.trace=? AND m.amount_cents=? AND c.client_id=?",o.source_reference,o.amount_cents,o.client_id)
        if(!found)findings.push({observation:o,kind:'missing_era',explanation:'Recorded EFT '+o.reference+' has no matching ERA trace and amount. Claims remain unchanged.',requestDraft:'Please provide the ERA for EFT trace '+o.source_reference+' and amount '+o.amount_cents+' cents.',citations:[o.id,o.reference,o.source_reference]})
      }else{
        const original=observations.find(x=>x.kind==='card'&&x.client_id===o.client_id&&x.source_reference===o.source_reference&&x.amount_cents===o.amount_cents&&x.id<o.id)
        if(original)findings.push({observation:o,kind:'possible_duplicate_card',explanation:'Two distinct settlement references cite the same patient, original charge and amount. Review the provider originals before any refund.',refundDraft:{amountCents:o.amount_cents,settlementReference:o.reference,originalCharge:o.source_reference,action:'Owner must verify and separately execute any refund in Stripe; nothing is refunded here.'},citations:[original.id,o.id,original.reference,o.reference,o.source_reference]})
      }
    }
    const statements: D1PreparedStatement[]=[]
    for(const finding of findings){
      const key=id(),payload=JSON.stringify({...finding,observation:undefined}),digest=await sha256(payload),o=finding.observation
      statements.push(stmt(db,`INSERT OR IGNORE INTO bm_finance_reviews(id,client_id,observation_id,kind,payload,sha256,prepared_by,prepared_at) VALUES(?,?,?,?,?,?,?,?)`,key,o.client_id,o.id,finding.kind,payload,digest,who.email,now()))
    }
    statements.push(...[...new Set([...observations,...sources].map(o=>o.client_id))].map(clientId=>audit(db,who,'finance.reconciled',clientId,null,month)))
    await commit(db,who,statements)
    const result=await rows(db,'SELECT r.id,r.client_id,r.kind,r.payload,r.sha256,r.approved_by FROM bm_finance_reviews r JOIN bm_finance_observations o ON o.id=r.observation_id WHERE substr(o.occurred_on,1,7)=? ORDER BY r.id',month)
    return {month,matching,payouts:await preparePayouts(db,who,month),recordedOnly:true,findings:result.map(r=>({...r,payload:JSON.parse(r.payload)})),outbound:'No request sent and no refund executed.'}
  }
  owner(who)
  if(name==='finance.eft.record') return recordEftOriginal(db,who,input)
  if(name==='finance.source.record') {
    const client=await clientVisible(db,who,input.clientId),kind=text(input.kind,'source_kind',10)
    insist(['charge','payout','accounting'].includes(kind),'invalid_source_kind')
    const amount=integer(input.amountCents,'amount',1,100_000_000),fee=integer(input.feeCents??0,'fee',0,100_000_000)
    insist(kind==='payout'||fee===0,'fees_only_apply_to_recorded_payouts')
    insist(input.confirm===true,'confirm_owner_reviewed_allocated_original')
    const key=id()
    await commit(db,who,[stmt(db,'INSERT INTO bm_finance_sources(id,client_id,kind,amount_cents,fee_cents,occurred_on,reference,source_reference,evidence,recorded_by,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',key,client.id,kind,amount,fee,day(input.occurredOn,'date'),text(input.reference,'reference',120),text(input.sourceReference,'original_charge',120),text(input.evidence,'source_evidence',500),who.email,now()),audit(db,who,'finance.source_recorded',client.id,key)])
    return {id:key,recordedOnly:true}
  }
  if(name==='finance.observation.record') {
    const client=await clientVisible(db,who,input.clientId),kind=text(input.kind,'observation_kind',10)
    insist(['eft','card'].includes(kind),'invalid_observation_kind')
    const key=id(),amount=integer(input.amountCents,'amount',1,100_000_000),date=day(input.occurredOn,'date')
    await commit(db,who,[stmt(db,'INSERT INTO bm_finance_observations(id,client_id,kind,amount_cents,occurred_on,reference,source_reference,evidence,recorded_by,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?)',key,client.id,kind,amount,date,text(input.reference,'settlement_reference',120),text(input.sourceReference,'original_trace_or_charge',120),text(input.evidence,'source_evidence',500),who.email,now()),audit(db,who,'finance.observation_recorded',client.id,key)])
    return {id:key}
  }
  insist(name==='finance.review.approve','unknown_command',404)
  insist(input.confirm===true,'confirm_preparation_only_no_outbound')
  const review=await one(db,'SELECT * FROM bm_finance_reviews WHERE id=?',text(input.id,'review',100))
  insist(review,'review_not_found',404)
  insist(input.sha256===review.sha256&&await sha256(review.payload)===review.sha256,'review_digest_changed',409)
  await commit(db,who,[stmt(db,'UPDATE bm_finance_reviews SET approved_by=?,approved_at=? WHERE id=? AND approved_at IS NULL',who.email,now(),review.id),guard(db,'changes()=1'),audit(db,who,'finance.preparation_approved',review.client_id,review.id,review.sha256)])
  return {approved:true,sha256:review.sha256,outbound:false,refunded:false}
}
