import { acceptContinuity, patientContinuity } from '../cases/continuity'
import { patientBookingPayments,portalBookingPayment } from '../payments/booking-prepayment'
import { patientLetters } from '../charting/letters'
import { retailNotices } from '../payments/retail'
import { cardRefundsFor, cardRefundReceipt } from '../payments/refunds'
import { cardEntryView, portalCardEntry } from '../payments/card-entry'
import { patientOutcomes, respondOutcome } from '../cases/outcomes-patient'
import {chooseLanguage,patientLanguage} from './language'
import {guardianActor,guardianChildren,selectGuardianChild} from './guardians'
import {patientProfile,submitProfile} from './profile'
import { patientRecordRequests, requestRecord } from './records'
import {aeobsFor} from '../payments/aeobs'
import { estimatesFor } from '../payments/estimates'
import { getVisitPolicy } from '../scheduling/policy'
import { portalAppointmentAction } from './scheduling'
import { portalWaitlist, portalWaitlistAction } from './waitlist'
import { externalReceipts } from '../payments/account-documents'
import { statementsFor, statementOriginal } from '../payments/statements'
import { patientPlans } from '../payments/plans'
import { periodSuperbillPdf } from '../payments/superbill-period'
import { type Bindings } from '../../auth.server'
import { audit, commit, guard, id, insist, now, one, rows, sha256, stmt, text, type Data } from '../domain/model'
import { savePatientMessage } from '../messages/patient'
import { destination, recipients } from '../messages/routing'
import { thread } from '../messages/thread'
import { paymentBlock } from '../payments/connect'
import { receiptPdf, statementPdf, superbillPdf } from '../payments/documents'
import { ledger } from '../payments/ledger'
import { patientActor, portalGuard, portalToken, type Patient } from './auth'
import { exerciseProgress, patientExercises } from './programs'
import { patientLanguageChoice } from '../patient-language'

/** The session's client id is the only patient selector accepted by portal reads. */
export async function portalHome(env: Bindings, patient: Patient, setupId?: string | null) {
  const db = env.DB, at = now()
  const bookingPayments=await patientBookingPayments(env,patient.clientId)
  const policy = await getVisitPolicy(db)
  const [clinic, appointments, exercises, messages, balance, block, receipts, superbills, messageRecipients, waitlist] = await Promise.all([
    one<{ clinic_name: string; time_zone: string }>(db, 'SELECT clinic_name,time_zone FROM bm_settings WHERE id=1'),
    rows(db, `SELECT a.id,a.start_at,a.end_at,a.status,a.visit_mode,a.video_ended_at,p.name AS practitioner,s.name AS service,s.self_book_enabled,
      CASE WHEN a.status='booked' AND a.end_at>? AND a.intake_token_hash IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bm_intake_responses r WHERE r.appointment_id=a.id) THEN 1 ELSE 0 END AS intake_open
      FROM bm_appointments a JOIN bm_staff p ON p.id=a.practitioner_id JOIN bm_services s ON s.id=a.service_id
      WHERE a.client_id=? ORDER BY a.start_at`, at, patient.clientId),
    patientExercises(db, patient), thread(db, patient.clientId), ledger(db, patient.clientId), paymentBlock(env, db),
    rows(db, "SELECT id,receipt_number,amount_cents,succeeded_at FROM bm_card_payments WHERE client_id=? AND status='succeeded' AND receipt_number IS NOT NULL ORDER BY succeeded_at DESC", patient.clientId),
    rows(db, "SELECT id,number,approved_at FROM bm_invoices WHERE client_id=? AND status='approved' ORDER BY number DESC", patient.clientId),
    recipients(db, patient.clientId),
    portalWaitlist(db, patient),
  ])
  await commit(db, null, [portalGuard(db, patient), audit(db, guardianActor(patient), 'portal.viewed', patient.clientId),
    audit(db, guardianActor(patient), 'message.thread_read', patient.clientId), ...messages.map(m => audit(db, guardianActor(patient), 'message.read', patient.clientId, m.id)),
    audit(db, guardianActor(patient), 'statement.opened', patient.clientId),
    audit(db, guardianActor(patient), 'retail.notices_read', patient.clientId),
  ])
  return {
    continuity: await patientContinuity(db, patient),
    letters: await patientLetters(db,patient),
    outcomeFollowthrough: await patientOutcomes(db, patient),
    language:await patientLanguage(db,patient),
    guardianChildren:await guardianChildren(db,patient),clientId:patient.clientId,profile:await patientProfile(db,patient),
    recordRequests: await patientRecordRequests(db,patient),
    clinic: clinic!, patient: { firstName: patient.firstName, lastName: patient.lastName }, waitlist,
    upcoming: appointments.filter(a => a.end_at >= at && a.status === 'booked').map(a => ({ ...a, canCancel: Date.parse(a.start_at) >= Date.now() + policy.noticeHours * 3600_000, canMove: a.self_book_enabled === 1 && Date.parse(a.start_at) >= Date.now() + policy.noticeHours * 3600_000 })),
    past: appointments.filter(a => a.end_at < at || a.status !== 'booked').reverse(),
    intake: appointments.filter(a => a.intake_open).map(a => ({ appointmentId: a.id, id: a.id, startAt: a.start_at, service: a.service })),
    exercises, messageRecipients, messages: messages.map(({ notification, ...m }) => m),
    paymentPlans: await patientPlans(db, patient.clientId),
    billing: { bookingPayments, retail:await retailNotices(db,patient.clientId), cardRefunds: await cardRefundsFor(db, patient.clientId), cardEntry: await cardEntryView(env, patient.clientId, 'portal', setupId), payerEstimates:await aeobsFor(db,patient.clientId,true), estimates: await estimatesFor(db,patient.clientId), ...balance, block, issuedStatements: await statementsFor(db, patient.clientId), statementUrl: '/portal/statement.pdf', receipts: [...receipts, ...await externalReceipts(db, patient.clientId)], superbills },
  }
}

async function intakeOpen(db: D1Database, patient: Patient, input: Data) {
  const appointmentId = text(input.appointmentId ?? input.id, 'appointment', 100), token = portalToken()
  const available = `EXISTS(SELECT 1 FROM bm_appointments a WHERE a.id=? AND a.client_id=? AND a.status='booked'
    AND a.end_at>? AND a.intake_token_hash IS NOT NULL AND NOT EXISTS(SELECT 1 FROM bm_intake_responses r WHERE r.appointment_id=a.id))`
  insist((await one<{ ok: number }>(db, `SELECT CASE WHEN (${available}) THEN 1 ELSE 0 END AS ok`, appointmentId, patient.clientId, now()))?.ok, 'open_intake_not_found', 404)
  await commit(db, null, [portalGuard(db, patient), guard(db, available, appointmentId, patient.clientId, now()),
    stmt(db, 'UPDATE bm_appointments SET intake_token_hash=? WHERE id=?', await sha256(token), appointmentId),
    audit(db, guardianActor(patient), 'intake.opened', patient.clientId, appointmentId),
  ])
  const booking = await one(db, `SELECT json_extract(visit_json,'$.intakeLanguage') AS language FROM bm_booking_payments
    WHERE appointment_id=? AND client_id=? AND state='booked'`, appointmentId, patient.clientId)
  const language = patientLanguageChoice(booking?.language)
  return { redirect: '/intake/' + token + (language ? '?lang=' + language : '') }
}

/** Patient sessions and private links share the immutable message writer. */
async function messageSend(env: Bindings, patient: Patient, input: Data) {
  const target = await destination(env.DB, patient.clientId, input)
  return savePatientMessage(env, patient.clientId, input, target, portalGuard(env.DB, patient), guardianActor(patient))
}

async function paymentOpen(env: Bindings, patient: Patient, input: Data) {
  const db = env.DB, block = await paymentBlock(env, db)
  insist(!block, block ?? '', 409)
  const token = portalToken(), linkId = id(), purpose = input.purpose === 'card' ? 'card' : 'balance'
  await commit(db, null, [portalGuard(db, patient),
    stmt(db, 'INSERT INTO bm_pay_links(id,token_hash,client_id,purpose,created_by,created_at,expires_at,delivery,delivery_result) VALUES(?,?,?,?,?,?,?,?,?)',
      linkId, await sha256(token), patient.clientId, purpose, `patient-portal:${patient.sessionId}`, now(), patient.expiresAt, 'shown', 'portal'),
    audit(db, guardianActor(patient), 'paylink.portal_opened', patient.clientId, linkId, purpose),
  ])
  return { redirect: '/pay/' + token }
}

export async function portalAction(env: Bindings, patient: Patient, name: string, input: Data) {
  switch (name) {
    case 'outcome.respond':return respondOutcome(env.DB,patient,input)
    case 'continuity.accept': return acceptContinuity(env.DB, patient, input)
    case 'language.choose':return chooseLanguage(env.DB,patient,input)
    case 'guardian.select':return selectGuardianChild(env.DB,patient,input)
    case 'profile.contact':case 'profile.insurance':return submitProfile(env.DB,patient,name,input)
    case 'record.request': return requestRecord(env.DB,patient)
    case 'appointment.book': case 'appointment.move': case 'appointment.cancel': return portalAppointmentAction(env, patient, name, input)
    case 'waitlist.add': case 'waitlist.remove': return portalWaitlistAction(env.DB, patient, name, input)
    case 'exercise.seen': return exerciseProgress(env.DB, patient, input, false)
    case 'exercise.done': return exerciseProgress(env.DB, patient, input, true)
    case 'message.send': return messageSend(env, patient, input)
    case 'intake.open': return intakeOpen(env.DB, patient, input)
    case 'booking.payment':return portalBookingPayment(env,patient,input)
    case 'payment.card': return portalCardEntry(env, patient, input)
    case 'payment.open': return paymentOpen(env, patient, input)
  }
  insist(false, 'unknown_command', 404)
}

/** Statements use the existing ledger/PDF directly, without making another bearer link. */
export async function portalStatement(db: D1Database, patient: Patient) {
  const document = await statementPdf(db, patient.clientId)
  await commit(db, null, [portalGuard(db, patient), audit(db, guardianActor(patient), 'statement.downloaded', patient.clientId)])
  return document
}

export async function portalDocument(db: D1Database, patient: Patient, kind: 'receipt' | 'superbill' | 'statement', key: string) {
  insist(kind === 'receipt' || kind === 'superbill' || kind === 'statement', 'document_not_found', 404)
  const allowed = kind === 'statement' ? await one(db, 'SELECT id FROM bm_patient_statements WHERE id=? AND client_id=? UNION ALL SELECT id FROM bm_cycle_statements WHERE id=? AND client_id=?', key, patient.clientId, key, patient.clientId) : kind === 'receipt'
    ? await one(db, "SELECT id FROM bm_card_payments WHERE id=? AND client_id=? AND status='succeeded' AND receipt_number IS NOT NULL UNION ALL SELECT id FROM bm_posted_account_entries WHERE id=? AND client_id=? AND receipt_base64 IS NOT NULL UNION ALL SELECT id FROM bm_retail_sales WHERE id=? AND client_id=?", key, patient.clientId, key, patient.clientId, key, patient.clientId)
    : await one(db, "SELECT id FROM bm_invoices WHERE id=? AND client_id=? AND status='approved'", key, patient.clientId)
  insist(allowed, 'document_not_found', 404)
  const document = kind === 'statement' ? await statementOriginal(db, patient.clientId, key) : kind === 'receipt' ? await receiptPdf(db, key) : await superbillPdf(db, key)
  await commit(db, null, [portalGuard(db, patient), audit(db, guardianActor(patient), kind + '.downloaded', patient.clientId, key)])
  return document
}


export async function portalPeriodSuperbill(db: D1Database, patient: Patient, from: string, to: string) {
  const document = await periodSuperbillPdf(db, patient.clientId, from, to)
  await commit(db, null, [portalGuard(db, patient), audit(db, guardianActor(patient), 'superbill.downloaded', patient.clientId, null, 'period')])
  return document
}

export async function portalRefundReceipt(db: D1Database, patient: Patient, key: string) {
  insist(await one(db, "SELECT 1 FROM bm_card_refunds WHERE id=? AND client_id=? AND status='confirmed'", key, patient.clientId), 'refund_receipt_not_found', 404)
  const doc = await cardRefundReceipt(db, key)
  await commit(db, null, [portalGuard(db, patient), audit(db, guardianActor(patient), 'refund.receipt_downloaded', patient.clientId, key)])
  return doc
}
