import { collectionCurrency } from '../clinic-currency'
import { terminalCommand, terminalState } from './terminal'
import { approveCardRefund, prepareCardRefund, reconcileCardRefund, cardRefundsFor } from './refunds'
import { retailCommand, retailFor, retailSalesAllowed, retailTaxRules } from './retail'
import { statementCycleCommand, statementCycleState, cyclePatient } from './statement-cycles'
import {manager,locationWrite} from '../domain/role-access'
import { seesBalances } from '../domain/model'
// Patient payment commands and the state the pages read. Every command resolves
// the live actor and enforces its role here; writes re-check authority in their
// own D1 batch (domain/model commit). Stripe calls use the clinic's sealed key.
import { statementsFor } from './statements'
import { accountEntriesFor, approveAccountEntry, prepareAccountEntry } from './account-entries'
import { visibleAppointment } from '../domain/booking'
import { clientVisible } from '../domain/clients'
import { audit, commit, guard, human, insist, need, one, rows, stmt, text, type Actor, type Data } from '../domain/model'
import { smsBlock, type SmsEnv } from '../sms'
import { liveCard, removeCard } from './cards'
import { chargeCardOnFile, reconcileCheckInCard } from './charges'
import { saveVisitCodes, savePractitionerNpi, visitCodes } from './codes'
import { connectStripe, disconnectStripe, stripeView } from './connect'
import { superbillFacts } from './documents'
import { ledger, openInvoices, parseDollars, checkInCollections, reserveCheckInCollection } from './ledger'
import { createLink } from './links'
import { balanceReview, clientPlans, planCommand } from './plans'

const deskRole = (who: Actor) => who.role === 'owner' || who.staffRole === 'reception'
const pendingCollectionRows = (db: D1Database, clientId?: string) => rows(db, `SELECT p.id,p.client_id,p.appointment_id,p.invoice_id,p.collection_purpose,p.kind,p.amount_cents,p.status,p.receipt_number,p.failure,p.payment_intent,t.payment_id AS terminal_payment,t.livemode,t.state AS terminal_state
  FROM bm_card_payments p JOIN bm_clients c ON c.id=p.client_id LEFT JOIN bm_terminal_payments t ON t.payment_id=p.id
  WHERE c.erased_at IS NULL AND (p.collection_purpose IS NOT NULL OR t.payment_id IS NOT NULL) AND p.status NOT IN ('succeeded','failed','expired')
  AND (? IS NULL OR p.client_id=?) ORDER BY p.created_at`, clientId ?? null, clientId ?? null)
const clinicName = async (db: D1Database) => (await one(db, 'SELECT clinic_name FROM bm_settings WHERE id=1'))!.clinic_name as string

async function saveCopay(db: D1Database, who: Actor, input: Data) {
  need(who, 'owner', 'reception'); human(who)
  const client = await clientVisible(db, who, input.clientId)
  const typed = String(input.copay ?? '').trim()
  const cents = typed === '' ? null : parseDollars(typed, 'copay')
  insist(cents === null || cents <= 1_000_000, 'invalid_copay')
  await commit(db, who, [stmt(db, 'UPDATE bm_clients SET copay_cents=?,version=version+1 WHERE id=?', cents, client.id), audit(db, who, 'client.copay_saved', client.id as string, client.id as string, cents === null ? 'cleared' : `${cents} cents`)])
  return { clientId: client.id, copayCents: cents }
}

async function chargeCopay(env: SmsEnv, db: D1Database, who: Actor, visit: Data) {
  need(who, 'owner', 'reception'); human(who)
  const client = await one(db, 'SELECT copay_cents FROM bm_clients WHERE id=?', visit.client_id)
  insist(Number(client?.copay_cents) > 0, 'set_the_patient_copay_in_their_file_first', 409)
  return chargeCardOnFile(env, db, who, { clientId: visit.client_id, amountCents: Number(client!.copay_cents), kind: 'copay', appointmentId: visit.id, description: `Copay at ${await clinicName(db)}` })
}

/** Check a patient in on the day of the visit; with `charge`, the copay goes on their card in the same action. */
async function checkIn(env: SmsEnv, db: D1Database, who: Actor, input: Data) {
  need(who, 'owner', 'reception', 'practitioner'); human(who)
  insist(!manager(who)||![true,'on'].includes(input.charge as any),'location_managers_cannot_charge',403)
  const charge = input.charge === 'on' || input.charge === true
  if (charge) collectionCurrency()
  const visit = await visibleAppointment(db, who, input.appointmentId)
  insist(visit.status === 'booked', 'only_a_booked_visit_can_be_checked_in', 409)
  insist(!visit.checked_in_at, 'already_checked_in', 409)
  insist(Math.abs(Date.parse(visit.start_at as string) - Date.now()) < 12 * 3600_000, 'check_in_on_the_day_of_the_visit', 409)
  await commit(db, who, [
    ...await locationWrite(db,who,visit.room_id),
    stmt(db, "UPDATE bm_appointments SET checked_in_at=?,checked_in_by=?,version=version+1 WHERE id=? AND status='booked' AND checked_in_at IS NULL", new Date().toISOString(), who.email, visit.id), guard(db, 'changes()=1'),
    audit(db, who, 'appointment.checked_in', visit.client_id as string, visit.id as string),
  ])
  const copay = charge ? await chargeCopay(env, db, who, visit) : null
  return { appointmentId: visit.id, checkedIn: true, copay }
}

async function chargeInvoice(env: SmsEnv, db: D1Database, who: Actor, input: Data) {
  need(who, 'owner', 'reception'); human(who)
  const invoice = await one(db, "SELECT * FROM bm_invoices WHERE id=? AND status='approved'", text(input.invoiceId, 'invoice', 100))
  insist(invoice, 'approved_invoice_not_found', 404)
  const open = (await openInvoices(db, invoice.client_id as string)).find(i => i.id === invoice.id)
  insist(open, 'there_is_no_patient_balance_to_charge_check_insurance_status', 409)
  const balance = (await checkInCollections(db,String(invoice.client_id))).find(i=>i.id===invoice.id)?.balance_cents??0
  insist(balance > 0, 'there_is_no_patient_balance_to_charge_check_insurance_status', 409)
  const {reservation}=await reserveCheckInCollection(db,invoice.client_id,{invoiceId:invoice.id,purpose:'balance',amount:String(Math.min(open.open_cents,balance)/100),confirm:true})
  return chargeCardOnFile(env, db, who, { reservation, clientId: invoice.client_id as string, amountCents: Math.min(open.open_cents, balance), kind: 'charge', invoiceId: invoice.id as string, description: `Payment to ${await clinicName(db)}` })
}


async function collectAtCheckIn(env: SmsEnv, db: D1Database, who: Actor, input: Data) {
 need(who,'owner','reception');human(who)
 const visit=await visibleAppointment(db,who,input.appointmentId),paymentId=text(input.paymentId,'payment_id',80)
 insist(/^[a-f0-9-]{36}$/.test(paymentId),'invalid_payment_id')
 const known=await one(db,'SELECT * FROM bm_card_payments WHERE id=?',paymentId)
 if(known){
  insist(known.appointment_id===visit.id && known.invoice_id===input.invoiceId && known.collection_purpose===input.purpose && known.amount_cents===parseDollars(input.amount),'payment_does_not_match_selection',409)
  insist(!await one(db,'SELECT 1 FROM bm_terminal_payments WHERE payment_id=?',paymentId),'use_terminal_status_for_this_payment',409)
  await commit(db,who,[audit(db,who,'payment.checkin_checked',visit.client_id,paymentId)])
  return reconcileCheckInCard(env,db,known)
 }
 insist(visit.checked_in_at && ['booked','attended'].includes(visit.status),'check_the_patient_in_first',409)
 insist(Math.abs(Date.parse(visit.start_at)-Date.now())<12*3600_000,'check_in_on_the_day_of_the_visit',409)
 const {amount,reservation}=await reserveCheckInCollection(db,visit.client_id,input)
 return chargeCardOnFile(env,db,who,{clientId:visit.client_id,amountCents:amount,kind:'charge',appointmentId:visit.id,invoiceId:input.invoiceId,paymentId,purpose:input.purpose,description:'Patient payment at check-in',reservation:[...reservation,guard(db,"EXISTS(SELECT 1 FROM bm_appointments WHERE id=? AND version=? AND checked_in_at IS NOT NULL AND status IN ('booked','attended'))",visit.id,visit.version)]})
}

export async function paymentCommand(env: SmsEnv, db: D1Database, who: Actor, name: string, input: Data) {
  insist(who.role !== 'agent', 'agents_can_only_prepare', 403)
  if(['pay.checkin.collect','pay.terminal.collect'].includes(name) && input.amount===undefined && Number.isSafeInteger(input.amountCents))input={...input,amount:(input.amountCents/100).toFixed(2)}
  if (['pay.statements.save', 'pay.plan.create', 'pay.plan.stop', 'pay.reminders.save', 'pay.reminders.stop', 'pay.review.save'].includes(name)) return planCommand(db, who, name, input)
  if (name.startsWith('pay.terminal.')) return terminalCommand(env, db, who, name, input)
  if (name.startsWith('pay.cycle.')) return statementCycleCommand(env, db, who, name, input)
  if (name.startsWith('pay.retail.')) return retailCommand(db,who,name,input)
  switch (name) {
    case 'pay.refund.prepare': return prepareCardRefund(env, db, who, input)
    case 'pay.refund.approve': return approveCardRefund(env, db, who, input)
    case 'pay.refund.reconcile': return reconcileCardRefund(env, db, who, input)
    case 'pay.entry.prepare': return prepareAccountEntry(db, who, input)
    case 'pay.entry.approve': return approveAccountEntry(db, who, input)
    case 'pay.stripe.connect': return connectStripe(env, db, who, input)
    case 'pay.stripe.disconnect': return disconnectStripe(env, db, who)
    case 'pay.npi.save': return savePractitionerNpi(db, who, input)
    case 'pay.codes.save': return saveVisitCodes(db, who, input)
    case 'pay.copay.save': return saveCopay(db, who, input)
    case 'pay.link.create': return createLink(env, db, who, input)
    case 'pay.card.remove': return removeCard(env, db, who, input)
    case 'pay.checkin.collect': return collectAtCheckIn(env,db,who,input)
    case 'pay.checkin': return checkIn(env, db, who, input)
    case 'pay.copay.charge': {
      const visit = await visibleAppointment(db, who, input.appointmentId)
      insist(visit.checked_in_at || visit.status === 'attended', 'check_the_patient_in_first', 409)
      return chargeCopay(env, db, who, visit)
    }
    case 'pay.invoice.charge': return chargeInvoice(env, db, who, input)
  }
  insist(false, 'unknown_command', 404)
}

/** What the schedule and Clinic pages need: Stripe and text availability, and today's check-ins. */
export async function paymentsState(env: SmsEnv, db: D1Database, who: Actor) {
  if (who.role === 'agent') return {}
  const desk = deskRole(who), stripe = await stripeView(env, db)
  const pending = desk ? await pendingCollectionRows(db) : []
  const today = await rows(db, `SELECT a.id,a.client_id,a.start_at,a.checked_in_at,c.copay_cents,cd.brand,cd.last4,
    (SELECT json_object('id',p.id,'status',p.status,'amount',p.amount_cents,'receipt',p.receipt_number,'failure',p.failure) FROM bm_card_payments p WHERE p.appointment_id=a.id AND p.kind='copay' ORDER BY p.created_at DESC LIMIT 1) AS copay
    FROM bm_appointments a JOIN bm_clients c ON c.id=a.client_id LEFT JOIN bm_cards cd ON cd.client_id=a.client_id AND cd.removed_at IS NULL
    WHERE (a.start_at BETWEEN ? AND ? OR a.id IN (SELECT appointment_id FROM bm_card_payments WHERE status NOT IN ('succeeded','failed','expired') AND (collection_purpose IS NOT NULL OR id IN (SELECT payment_id FROM bm_terminal_payments)))) AND c.erased_at IS NULL AND (? OR a.practitioner_id=?)`, new Date(Date.now() - 12 * 3600_000).toISOString(), new Date(Date.now() + 12 * 3600_000).toISOString(), desk ? 1 : 0, who.staffId ?? '')
  const collectionOptions = new Map<string, Data[]>()
  if(desk)for(const v of today)if(!collectionOptions.has(v.client_id))collectionOptions.set(v.client_id,await checkInCollections(db,v.client_id))
  const collectionPayments=desk?await rows(db,"SELECT id,appointment_id,invoice_id,collection_purpose,amount_cents,status,receipt_number,failure FROM bm_card_payments WHERE collection_purpose IS NOT NULL AND client_id IN (SELECT client_id FROM bm_appointments WHERE start_at BETWEEN ? AND ?) ORDER BY created_at DESC",new Date(Date.now()-12*3600_000).toISOString(),new Date(Date.now()+12*3600_000).toISOString()):[]
  const visits = Object.fromEntries(today.map(v => [v.id, { canCollect: Math.abs(Date.parse(v.start_at)-Date.now()) < 12*3600_000, checkedInAt: v.checked_in_at, ...(desk ? { pendingCollections:pending.filter(p=>p.appointment_id===v.id), collectionPayments:collectionPayments.filter(p=>p.appointment_id===v.id && !pending.some(r=>r.id===p.id)), collections: collectionOptions.get(v.client_id), copayCents: v.copay_cents, card: v.brand ? { brand: v.brand, last4: v.last4 } : null, copay: v.copay ? JSON.parse(v.copay as string) : null } : {}) }]))
  const npis = who.role === 'owner' ? await rows(db, "SELECT id,name,npi FROM bm_staff WHERE role='practitioner' AND erased_at IS NULL ORDER BY name") : []
  return { payments: { terminal: await terminalState(db, who), stripe: desk ? stripe : { block: stripe.block }, smsBlock: (await smsBlock(env)), visits, npis, ...(desk ? { bookingReview: await rows(db,"SELECT id,client_id,amount_cents,start_at,review_reason FROM bm_booking_payments WHERE state='review' OR (state='reserved' AND attempted_at IS NOT NULL) ORDER BY created_at"), cycles: await statementCycleState(db), review: await balanceReview(db) } : {}) } }
}

/** The billing part of a client file: codes for the visits this actor sees, and for the desk the ledger and card. */
export async function clientBilling(env: SmsEnv, db: D1Database, who: Actor, clientId: string) {
  const codes = await visitCodes(db, { clientId })
  if (!deskRole(who)) return { codes, ...(seesBalances(who) ? { balanceCents: (await openInvoices(db, clientId)).reduce((sum, i) => sum + i.open_cents, 0) } : {}) }
  const client = await one(db, 'SELECT copay_cents,email,phone FROM bm_clients WHERE id=?', clientId)
  const invoices = await rows(db, "SELECT id FROM bm_invoices WHERE client_id=? AND status='approved' ORDER BY number DESC LIMIT 24", clientId)
  const superbills = await Promise.all(invoices.map(async i => { const f = await superbillFacts(db, i.id as string); return { invoiceId: i.id, number: f.invoice.number, serviceDate: f.v.serviceDate, missing: f.missing } }))
  return {
    pendingCollections: await pendingCollectionRows(db, clientId),
    cardRefunds: await cardRefundsFor(db, clientId),
    retail: await retailFor(db,clientId), retailSalesAllowed: await retailSalesAllowed(db,who), retailTaxRules: await retailTaxRules(db,who), cycle: await cyclePatient(db, clientId), codes, copayCents: client?.copay_cents ?? null, hasEmail: !!client?.email, hasPhone: !!client?.phone,
    card: await liveCard(db, clientId), ledger: await ledger(db, clientId), open: await openInvoices(db, clientId), superbills,
    ...await clientPlans(db, clientId),
    account: await accountEntriesFor(db, clientId),
    statements: await statementsFor(db, clientId),
    payments: await rows(db, 'SELECT id,appointment_id,(SELECT mode FROM bm_booking_payments b WHERE b.payment_id=bm_card_payments.id) AS booking_mode,kind,collection_purpose,invoice_id,amount_cents,applied_cents,refunded_cents,stripe_account_id,stripe_customer_id,payment_intent,status,card_brand,card_last4,failure,receipt_number,receipt_delivery,created_at,succeeded_at FROM bm_card_payments WHERE client_id=? ORDER BY created_at DESC LIMIT 50', clientId),
    links: await rows(db, 'SELECT id,purpose,created_by,created_at,expires_at,delivery,delivery_result,opened_at FROM bm_pay_links WHERE client_id=? ORDER BY created_at DESC LIMIT 10', clientId),
    stripe: await stripeView(env, db), smsBlock: (await smsBlock(env)),
  }
}
