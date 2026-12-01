import { audit, commit, day, DomainError, guard, id, insist, integer, one, optional, rows, stmt, text, type Actor, type Data } from '../domain/model'
import { validNpi } from '../payments/codes'
import { episodeChoice } from '../episodes'
import { insuranceClient, policyFor, yes } from './access'

import { policyRecord, policyStatement, postal, stateCode } from './policy'

export async function saveInsuranceSettings(db: D1Database, who: Actor, input: Data) {
  insist(who.role === 'owner', 'only_the_owner_can_change_insurance_settings', 403)
  const npi = text(input.billingNpi, 'billing_npi', 10), tax = text(input.taxId, 'tax_id', 12).replace(/-/g, '')
  insist(validNpi(npi), 'invalid_billing_npi'); insist(/^\d{9}$/.test(tax), 'invalid_tax_id')
  const phone = text(input.contactPhone, 'contact_phone', 20).replace(/\D/g, '')
  insist(/^\d{10}$/.test(phone), 'invalid_contact_phone')
  // The clearinghouse submitter ID is needed only once claims are sent electronically.
  const production = yes(input.production), sender = (optional(input.senderId, 'sender_id', 15) ?? '').toUpperCase()
  insist(!sender || /^[A-Za-z0-9]+$/.test(sender), 'invalid_sender_id'); insist(sender || !production, 'sender_id_required_for_sending')
  const missing = production ? await rows(db, "SELECT name FROM bm_payers WHERE receiver_id='' ORDER BY name") : []
  if (missing.length) throw new DomainError(`Before turning on electronic sending, add the Interchange receiver ID for ${missing.map(p => p.name).join(', ')} in the payer list.`, 409)
  await commit(db, who, [stmt(db, `INSERT INTO bm_insurance_settings(id,billing_npi,tax_id,address,city,state,postal_code,sender_id,contact_name,contact_phone,production) VALUES(1,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET billing_npi=excluded.billing_npi,tax_id=excluded.tax_id,address=excluded.address,city=excluded.city,state=excluded.state,postal_code=excluded.postal_code,sender_id=excluded.sender_id,contact_name=excluded.contact_name,contact_phone=excluded.contact_phone,production=excluded.production,version=bm_insurance_settings.version+1`,
  npi,tax,text(input.address,'address',100),text(input.city,'city',30),stateCode(input.state),postal(input.postalCode),sender,text(input.contactName,'contact_name',60),phone,production?1:0), audit(db,who,'insurance.settings_saved',null)])
  return { saved: true }
}
export async function savePayer(db: D1Database, who: Actor, input: Data) {
  insist(who.role === 'owner', 'only_the_owner_can_change_payers', 403)
  const key = input.id ? text(input.id,'payer',100) : id(), medicare = yes(input.medicare)
  const method = input.unitMethod || (medicare ? 'cms' : null)
  insist(method === null || method === 'cms' || method === 'ama' || method === 'fixed', 'invalid_unit_method')
  insist(!medicare || method === 'cms', 'medicare_requires_cms_units')
  const fixed = method === 'fixed' ? integer(input.fixedUnitMinutes, 'fixed_unit_minutes', 1, Number.MAX_SAFE_INTEGER) : null
  const payerCode = text(input.payerId,'payer_id',50).toUpperCase(), receiver = (optional(input.receiverId,'receiver_id',15) ?? '').toUpperCase()
  insist(/^[A-Za-z0-9]+$/.test(payerCode), 'invalid_payer_id'); insist(!receiver || /^[A-Za-z0-9]+$/.test(receiver), 'invalid_receiver_id')
  const sending = await one(db, 'SELECT production FROM bm_insurance_settings WHERE id=1')
  insist(receiver || !sending?.production, 'receiver_id_required_for_sending')
  const same = await one(db, 'SELECT name FROM bm_payers WHERE payer_id=? AND id<>?', payerCode, key)
  if (same) throw new DomainError(`${same.name} already uses payer ID ${payerCode}. Open ${same.name} in the payer list to change it instead of adding it again.`, 409)
  const videoModifier = (optional(input.videoModifier, 'video_modifier', 2) ?? '').toUpperCase()
  insist(!videoModifier || /^[A-Z0-9]{2}$/.test(videoModifier), 'invalid_video_modifier')
  const fees = input.fees === undefined ? null : input.fees
  insist(fees === null || (Array.isArray(fees) && fees.length <= 200), 'invalid_fee_schedule')
  await commit(db,who,[stmt(db,`INSERT INTO bm_payers(id,name,payer_id,receiver_id,medicare,unit_method,fixed_unit_minutes,requires_referral,video_modifier) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,payer_id=excluded.payer_id,receiver_id=excluded.receiver_id,medicare=excluded.medicare,unit_method=excluded.unit_method,fixed_unit_minutes=excluded.fixed_unit_minutes,requires_referral=excluded.requires_referral,video_modifier=CASE WHEN ? THEN excluded.video_modifier ELSE bm_payers.video_modifier END,version=bm_payers.version+1`,key,text(input.name,'payer_name',100),payerCode,receiver,medicare?1:0,method === 'fixed' ? null : method,fixed,yes(input.requiresReferral)?1:0,videoModifier,input.videoModifier === undefined ? 0 : 1),
    ...(fees === null ? [] : [stmt(db,'DELETE FROM bm_payer_fees WHERE payer_id=?',key), ...fees.map((f: Data) => { const code = text(f.code,'cpt',5); insist(/^(?:\d{4}[\dA-Z]|[A-Z]\d{4})$/.test(code),'invalid_cpt'); return stmt(db,'INSERT INTO bm_payer_fees(payer_id,code,cents) VALUES(?,?,?)',key,code,integer(f.cents,'fee_cents',1)) })]),audit(db,who,'insurance.payer_saved',null,key)])
  return { id:key }
}
export async function saveEnrollment(db: D1Database, who: Actor, input: Data) {
  insist(who.role === 'owner', 'only_the_owner_can_change_enrollments',403)
  const payer = text(input.payerId,'payer',100), staff = text(input.practitionerId,'practitioner',100), taxonomy = text(input.taxonomy,'taxonomy',10).toUpperCase()
  insist(/^\d{9}[A-Z]$/.test(taxonomy),'invalid_taxonomy')
  await commit(db,who,[guard(db,"EXISTS(SELECT 1 FROM bm_staff WHERE id=? AND role='practitioner' AND erased_at IS NULL)",staff),stmt(db,'INSERT INTO bm_payer_enrollments(payer_id,practitioner_id,taxonomy,active) VALUES(?,?,?,?) ON CONFLICT(payer_id,practitioner_id) DO UPDATE SET taxonomy=excluded.taxonomy,active=excluded.active',payer,staff,taxonomy,yes(input.active)?1:0),stmt(db,'UPDATE bm_payers SET version=version+1 WHERE id=?',payer),audit(db,who,'insurance.enrollment_saved',null,staff)])
  return { saved:true }
}
export async function savePolicy(db: D1Database, who: Actor, input: Data) {
  const client = await insuranceClient(db,who,input.clientId), key = input.id ? text(input.id,'policy',100) : id()
  const previous = input.id ? await policyFor(db,who,key) : null
  insist(!previous || previous.client_id === client.id,'policy_patient_cannot_change')
  const policy = policyRecord(client, input, key)
  await commit(db,who,[guard(db,'EXISTS(SELECT 1 FROM bm_clients WHERE id=? AND erased_at IS NULL)',client.id),
    ...(previous ? [guard(db,'EXISTS(SELECT 1 FROM bm_policies WHERE id=? AND version=?)',key,previous.version)] : []),
    policyStatement(db,policy),audit(db,who,'insurance.policy_saved',client.id,key)])
  return { id:key,clientId:client.id }
}
export async function authorizationWrite(db: D1Database, who: Actor, input: Data) {
  const policy = await policyFor(db,who,input.policyId), key = input.id ? text(input.id,'authorization',100) : id()
  const start = day(input.startsOn,'starts_on'), end = day(input.endsOn,'ends_on')
  insist(end >= start,'authorization_end_precedes_start')
  const action = input.bookingAction??'warn'; insist(['warn','block'].includes(action),'invalid_booking_action')
  const previous = input.id ? await one(db,'SELECT * FROM bm_authorizations WHERE id=?',key) : null
  insist(!input.id || previous?.policy_id === policy.id,'authorization_not_found',404)
  const staff = optional(input.practitionerId,'practitioner',100)
  const kind = input.allowanceKind ?? previous?.allowance_kind ?? 'visits'
  insist(kind === 'visits' || kind === 'units', 'invalid_allowance_kind')
  insist(!previous?.imported_cutover_on || kind === previous.allowance_kind, 'imported_authorization_dimension_cannot_change', 409)
  const units = kind === 'units' ? integer(input.units ?? previous?.units, 'units', 1, 1_000_000) : null
  const perVisit = kind === 'units' ? integer(input.unitsPerVisit ?? previous?.units_per_visit, 'units_per_visit', 1, 10_000) : null
  const visits = kind === 'visits' ? integer(input.visits ?? previous?.visits, 'visits', 1, 10_000) : 1
  const low = integer(input.lowRemainder ?? previous?.low_remainder ?? 2, 'low_remainder', 0, 1_000_000)
  let scope: unknown = input.cptScope ?? previous?.cpt_scope ?? []
  if (typeof scope === 'string') {
    try { scope = JSON.parse(scope) } catch { insist(false, 'invalid_cpt_scope') }
  }
  insist(Array.isArray(scope) && scope.length <= 200 && scope.every(code => typeof code === 'string' && /^(?:\d{4}[\dA-Z]|[A-Z]\d{4})$/.test(code)), 'invalid_cpt_scope')
  const cptScope = JSON.stringify([...new Set(scope as string[])])
  // REF-003: a new authorization joins the chosen or only open episode; an edit keeps its filing.
  const filing = previous ? [] : await episodeChoice(db,who,policy.client_id as string,'authorization',key,input.episodeId)
  const statements = [guard(db,'EXISTS(SELECT 1 FROM bm_policies WHERE id=? AND version=?)',policy.id,policy.version),...filing,...(staff?[guard(db,"EXISTS(SELECT 1 FROM bm_staff WHERE id=? AND role='practitioner' AND active=1 AND erased_at IS NULL)",staff)]:[]),...(previous?[guard(db,'EXISTS(SELECT 1 FROM bm_authorizations WHERE id=? AND version=?)',key,previous.version)]:[]),stmt(db,`INSERT INTO bm_authorizations(id,policy_id,number,starts_on,ends_on,visits,practitioner_id,booking_action,allowance_kind,units,units_per_visit,cpt_scope,low_remainder) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET number=excluded.number,starts_on=excluded.starts_on,ends_on=excluded.ends_on,visits=excluded.visits,practitioner_id=excluded.practitioner_id,booking_action=excluded.booking_action,allowance_kind=excluded.allowance_kind,units=excluded.units,units_per_visit=excluded.units_per_visit,cpt_scope=excluded.cpt_scope,low_remainder=excluded.low_remainder,version=bm_authorizations.version+1`,key,policy.id,text(input.number,'authorization_number',50),start,end,visits,staff,action,kind,units,perVisit,cptScope,low),stmt(db,'UPDATE bm_policies SET version=version+1 WHERE id=?',policy.id),audit(db,who,'insurance.authorization_saved',policy.client_id,key)]
  return { id:key, statements }
}

export async function saveAuthorization(db: D1Database, who: Actor, input: Data) {
  const write = await authorizationWrite(db, who, input)
  await commit(db, who, write.statements)
  return { id: write.id }
}
