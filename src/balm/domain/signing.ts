import { noteChargeCatalog } from '../codesets/charge-catalog'
import { chargeCode } from '../charting/cpt'
import { noteTemplate } from '../charting/template-catalog'
import { validateClinical } from '../charting/clinical-validation'
import {dailySignature} from './assistant-daily'
// Review and sign: the author signs the exact revision they reviewed with their
// typed name and credentials; the signature records the time and the SHA-256 of
// what was signed, and the database refuses any later change to a signed note
// (migrations/core/0017_balm_charting.sql). Later changes are signed addenda.
import { assistantNote, supervised } from './role-access'
import { licensedSql, pendingSubmission, submissionContext, supervisorFor } from './supervision'
import { documentationAlerts } from '../charting/compliance'
import { template } from '../charting/templates'
import { diagnosisGuards } from './notes'
import { payerBilling, primaryUnitMethod } from '../insurance/unit-method'
import { mipsSignature } from '../reports/mips'
import { audit, commit, guard, human, id, insist, now, one, practitionerId, sha256, stmt, text, type Actor, type Data } from './model'

const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

async function authored(db: D1Database, who: Actor, noteId: unknown) {
  human(who)
  const note = await one(db, 'SELECT * FROM bm_notes WHERE id=?', text(noteId, 'id', 100))
  insist(note && note.author_id === practitionerId(who), 'note_not_found', 404)
  const staff = (await one(db, 'SELECT name,credentials,discipline FROM bm_staff WHERE id=?', note.author_id))!
  return { note, staff }
}

/** The signer's typed name must be their own; credentials (PT, DPT · OTR/L · CCC-SLP) are required. */
function signer(staff: Data, input: Data) {
  insist(input.attest === true || input.attest === 'on', 'confirm_you_reviewed_this_note')
  const typed = text(input.signature, 'signature', 160)
  insist(same(typed, staff.name), 'type_your_full_name_as_it_appears_on_your_staff_record')
  const credentials = String(input.credentials ?? staff.credentials ?? '').trim()
  insist(credentials, 'enter_your_credentials_to_sign')
  return { name: staff.name as string, credentials: text(credentials, 'credentials', 60) }
}

/** What a signature seals: the note, the exact revision, its content and the signer, at the time of signing. */
export const signedDigest = (note: Data, revision: Data, sections: unknown, by: { name: string; credentials: string }, signedAt: string) =>
  sha256(JSON.stringify({ note: note.id, revision: revision.number, template: note.template, body: revision.body, sections, charges: revision.charges, documentation: revision.documentation, ...(revision.clinical ? { clinical: revision.clinical, templateDefinition: note.template_snapshot } : {}), signer: by, signedAt }))

export async function signNote(db: D1Database, who: Actor, input: Data, mode: 'author' | 'submit' | 'cosign' = 'author') {
  human(who)
  insist(mode !== 'author' || !supervised(who) || who.staffKind==='assistant'&&input.ruleId, 'submit_to_your_supervisor', 403)
  let note: Data, staff: Data
  const pending = mode === 'cosign' ? await one(db,`SELECT s.* FROM bm_note_submissions s WHERE s.note_id=? AND NOT EXISTS(SELECT 1 FROM bm_note_reviews r WHERE r.submission_id=s.id AND r.decision='returned') ORDER BY s.revision DESC LIMIT 1`,text(input.id,'note',100)) : null
  if (mode === 'cosign') {
    insist(!supervised(who) && pending?.supervisor_id===practitionerId(who),'supervision_not_found',404)
    note=(await one(db,'SELECT * FROM bm_notes WHERE id=?',input.id))!
    staff=(await one(db,'SELECT name,credentials FROM bm_staff WHERE id=?',practitionerId(who)))!
    insist(await one(db,'SELECT 1 WHERE '+licensedSql,practitionerId(who),note.author_id),'active_same_discipline_supervisor_required',409)
  } else ({note,staff}=await authored(db,who,input.id))
  const supervisor = mode === 'submit' ? await supervisorFor(db,who) : null
  insist(!note.signed_at, 'note_already_signed', 409)
  // A note records care given: it is signed once its visit has started, and never for a canceled visit.
  const visit = note.appointment_id ? await one(db, 'SELECT start_at,status FROM bm_appointments WHERE id=?', note.appointment_id) : null
  if (visit) {
    insist(visit.status !== 'cancelled', 'the_visit_was_canceled_so_this_note_cannot_be_signed', 409)
    insist(Date.parse(visit.start_at as string) <= Date.now(), 'sign_the_note_once_the_visit_has_started', 409)
  }
  const latest = (await one(db, 'SELECT * FROM bm_note_revisions WHERE note_id=? ORDER BY number DESC LIMIT 1', note.id))!
  insist(input.revision !== undefined && Number(input.revision) === latest.number, 'note_changed_reload', 409)
  if (mode !== 'cosign') { const definition = noteTemplate(note); assistantNote(who, definition ? `${definition.discipline}.${definition.kind}` : note.template, JSON.parse(latest.charges as string || '[]')) }
  const t = noteTemplate(note), sections = latest.sections ? JSON.parse(latest.sections as string) : null
  if (t) {
    validateClinical(t, latest, sections ?? [])
  } else insist(String(latest.body).trim(), 'note_is_empty')
  const catalog=await noteChargeCatalog(db,note.appointment_id)
  const signedCharges=JSON.parse(latest.charges as string || '[]')
  for(const attestation of JSON.parse(latest.clinical || '{}').distinctServices ?? [])insist(signedCharges.some((c:Data)=>c.code===attestation.code1)&&signedCharges.some((c:Data)=>c.code===attestation.code2),'attested_services_must_be_in_this_note')
  for (const charge of signedCharges) {
    const current=catalog.items.find(c=>c.code===charge.code)
    insist(current && current.timed===chargeCode(charge).timed,'review_this_charge_against_the_service_dates_licensed_cpt_release',409)
    if (chargeCode(charge).timed) insist(charge.minutes > 0, `Record minutes for intervention ${charge.code} before signing.`)
  }
  const requiredVersion = await one(db, 'SELECT COALESCE(SUM(version),0) AS total FROM bm_payer_documentation')
  const policyVersion = await one(db, 'SELECT COALESCE(SUM(version),0) AS total FROM bm_policies')
  const alerts = note.appointment_id ? await documentationAlerts(db, note.appointment_id, latest, note.template) : []
  const missing = alerts.find(a => a.blocking)
  insist(!missing, missing?.message ?? 'complete_required_documentation')
  const basis = await primaryUnitMethod(db, note.client_id as string, (visit?.start_at ?? note.created_at) as string)
  const independent=mode==='author'&&who.staffKind==='assistant'?await dailySignature(db,who,note,input,basis.payerId):[]
  const billing = payerBilling(JSON.parse(latest.charges as string || '[]'), basis.method, basis.fixedUnitMinutes)
  if ('cmsTie' in billing && billing.cmsTie && !billing.cmsTie.resolved) {
    insist(false, `Choose exactly ${billing.cmsTie.units} tied CMS code${billing.cmsTie.units === 1 ? '' : 's'} before signing: ${billing.cmsTie.codes.join(', ')}`)
  }
  const diagnoses = await diagnosisGuards(db, note.appointment_id, JSON.parse(latest.charges as string || '[]'))
  const by = signer(staff, input), signedAt = now()
  const supervision = mode === 'cosign' ? text(input.supervisionGiven, 'supervision_given', 20) : ''
  insist(mode !== 'cosign' || ['in_room','on_site','general'].includes(supervision), 'record_the_supervision_given')
  const authorDigest = await signedDigest(note, latest, sections, by, signedAt)
  const digest = pending ? await sha256(JSON.stringify({supervisor:authorDigest,author:pending.sha256,submission:pending.id,supervisionGiven:supervision})) : authorDigest
  if (mode === 'submit') {
    const submissionId=id(),context=await submissionContext(db,note,input)
    await commit(db,who,[catalog.guard,guard(db,licensedSql,supervisor,note.author_id),
      guard(db,'NOT EXISTS(SELECT 1 FROM bm_note_revisions WHERE note_id=? AND number>?)',note.id,latest.number),
      guard(db,'EXISTS(SELECT 1 FROM bm_notes WHERE id=? AND signed_at IS NULL)',note.id),
      stmt(db,'INSERT INTO bm_note_submissions(id,note_id,revision,supervisor_id,author_name,author_credentials,submitted_at,sha256,author_kind,author_discipline,plan_id,due_at,deadline_basis) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',submissionId,note.id,latest.number,supervisor,by.name,by.credentials,signedAt,digest,who.staffKind,staff.discipline,context.planId,context.dueAt,context.basis),
      audit(db,who,'note.submitted',note.client_id as string,note.id as string,`revision ${latest.number}`)])
    return {id:note.id,status:'awaiting_cosignature',revision:latest.number}
  }
  if (pending) insist(pending.revision===latest.number,'note_changed_reload',409)
  const quality = await mipsSignature(db, who, note, latest, signedCharges)
  await commit(db, who, [
    catalog.guard,...diagnoses,...independent,
    ...(pending ? [guard(db,licensedSql,practitionerId(who),note.author_id),stmt(db,"INSERT INTO bm_note_reviews(submission_id,decision,reason,reviewed_at,reviewed_by,supervision_given) VALUES(?,'cosigned','',?,?,?)",pending.id,signedAt,who.email,supervision)] : []),
    ...(basis.payerId ? [guard(db, 'EXISTS(SELECT 1 FROM bm_payers WHERE id=? AND version=?)', basis.payerId, basis.payerVersion)] : []),
    guard(db, '(SELECT COALESCE(SUM(version),0) FROM bm_payer_documentation)=?', requiredVersion!.total),
    guard(db, '(SELECT COALESCE(SUM(version),0) FROM bm_policies)=?', policyVersion!.total),
    guard(db, 'NOT EXISTS(SELECT 1 FROM bm_note_revisions WHERE note_id=? AND number>?)', note.id, latest.number),
    ...(visit ? [guard(db, "EXISTS(SELECT 1 FROM bm_appointments WHERE id=? AND start_at=? AND status!='cancelled')", note.appointment_id, visit.start_at)] : []),
    stmt(db, 'UPDATE bm_notes SET signed_at=?,signed_revision=?,signer_name=?,signer_credentials=?,signed_sha256=? WHERE id=? AND signed_at IS NULL', signedAt, latest.number, by.name, by.credentials, digest, note.id),
    guard(db, 'EXISTS(SELECT 1 FROM bm_notes WHERE id=? AND signed_at=?)', note.id, signedAt),
    ...quality,
    audit(db, who, 'note.signed', note.client_id as string, note.id as string, `revision ${latest.number}`),
  ])
  return { id: note.id, status: 'signed', signedAt, revision: latest.number, signer: by, sha256: digest }
}

export async function addAddendum(db: D1Database, who: Actor, input: Data) {
  const { note, staff } = await authored(db, who, input.id)
  insist(note.signed_at, 'sign_the_note_first_or_edit_the_draft', 409)
  const body = text(input.body, 'addendum', 8000), writtenAt = now(), addendumId = id()
  const by = { name: staff.name as string, credentials: (note.signer_credentials as string) || (staff.credentials as string) }
  await commit(db, who, [
    stmt(db, 'INSERT INTO bm_note_addenda(id,note_id,author_id,body,written_at,signer_name,signer_credentials,sha256) VALUES(?,?,?,?,?,?,?,?)', addendumId, note.id, note.author_id, body, writtenAt, by.name, by.credentials,
      await sha256(JSON.stringify({ note: note.id, body, signer: by, writtenAt }))),
    audit(db, who, 'note.addendum', note.client_id as string, note.id as string),
  ])
  return { id: addendumId, noteId: note.id, writtenAt }
}
