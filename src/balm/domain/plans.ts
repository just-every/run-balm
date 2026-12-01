// Plan of care: goals, frequency and duration from the evaluation, signed by the
// therapist and sent to the referring physician. Certification uses a private
// link or a signed original filed by a treating clinician. The link is stored
// only as its SHA-256; the plan's content is fixed once sent.
import { audit, commit, day, email, guard, human, insist, integer, now, one, optional, practitionerId, rows, sha256, stmt, text, type Actor, type Data } from './model'
import { clientVisible } from './clients'
import { episodeChoice } from '../episodes'
import { hostDateAt } from '../availability/timezone'
import { chartDocumentWrite } from '../chart-history/documents'
import { attachment } from '../messages/attachments'
import { supervised } from './role-access'

const LINK_DAYS = 30
const pendingPlan = "id=? AND status='sent' AND version=?"
const addDays = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10)
const token = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

/** Medicare certifies a plan for its duration, at most 90 days from the start of care. */
export const certifiedThrough = (startDate: string, durationWeeks: number) => addDays(startDate, Math.min(durationWeeks * 7, 90) - 1)

export async function sendPlan(db: D1Database, who: Actor, input: Data) {
  human(who)
  const author = practitionerId(who)
  insist(author, 'only_practitioners_write_plans_of_care', 403)
  const client = await clientVisible(db, who, input.clientId)
  const staff = (await one(db, 'SELECT name,credentials FROM bm_staff WHERE id=?', author))!
  const clinic = (await one(db, 'SELECT clinic_name,address FROM bm_settings WHERE id=1'))!
  insist(input.attest === true || input.attest === 'on', 'confirm_you_reviewed_this_plan')
  insist(same(text(input.signature, 'signature', 160), staff.name as string), 'type_your_full_name_as_it_appears_on_your_staff_record')
  const credentials = String(input.credentials || staff.credentials || '').trim()
  insist(credentials, 'enter_your_credentials_to_sign')
  const noteId = input.noteId ? text(input.noteId, 'note', 100) : null
  if (noteId) insist(await one(db, 'SELECT 1 FROM bm_notes WHERE id=? AND client_id=? AND author_id=?', noteId, client.id, author), 'note_not_found', 404)
  const startDate = day(input.startDate, 'start_date'), durationWeeks = integer(input.durationWeeks, 'duration_weeks', 1, 52)
  const content = {
    clinic: { name: clinic.clinic_name, address: clinic.address }, patient: { name: `${client.first_name} ${client.last_name}`, dateOfBirth: client.date_of_birth },
    diagnoses: text(input.diagnoses, 'diagnoses', 2000), shortTermGoals: text(input.shortTermGoals, 'short_term_goals', 4000), longTermGoals: text(input.longTermGoals, 'long_term_goals', 4000),
    frequencyPerWeek: integer(input.frequencyPerWeek, 'frequency_per_week', 1, 7), durationWeeks, interventions: text(input.interventions, 'interventions', 2000),
    startDate, certifiedThrough: certifiedThrough(startDate, durationWeeks), therapist: { name: staff.name, credentials: text(credentials, 'credentials', 60) },
  }
  const physicianName = text(input.physicianName, 'physician_name', 160), physicianEmail = email(input.physicianEmail, 'physician_email')
  const link = token(), at = now(), planId = crypto.randomUUID(), serialized = JSON.stringify(content)
  // REF-003: a plan written from a visit's note joins that visit's open episode unless another is chosen.
  const visit = noteId ? (await one(db, "SELECT r.episode_id FROM bm_notes n JOIN bm_episode_records r ON r.record_kind='visit' AND r.record_id=n.appointment_id WHERE n.id=?", noteId))?.episode_id as string | undefined : undefined
  const filing = await episodeChoice(db, who, client.id as string, 'plan', planId, input.episodeId, visit)
  await commit(db, who, [...filing,
    guard(db, 'EXISTS(SELECT 1 FROM bm_appointments WHERE client_id=? AND practitioner_id=?)', client.id, author),
    stmt(db, `INSERT INTO bm_plans_of_care(id,client_id,author_id,note_id,content,content_sha256,therapist_name,therapist_credentials,created_at,physician_name,physician_email,sign_token_hash,sign_token_expires_at,sent_at,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'sent')`, planId, client.id, author, noteId, serialized, await sha256(serialized), staff.name, content.therapist.credentials, at,
    physicianName, physicianEmail, await sha256(link), new Date(Date.now() + LINK_DAYS * 86400_000).toISOString(), at),
    audit(db, who, 'plan.sent', client.id as string, planId),
  ])
  return { id: planId, token: link, physicianName, physicianEmail }
}

/** A fresh link for an unsigned plan; the previous link stops working. */
export async function resendPlan(db: D1Database, who: Actor, input: Data) {
  human(who)
  const plan = await one(db, "SELECT * FROM bm_plans_of_care WHERE id=? AND status='sent'", text(input.id, 'id', 100))
  insist(plan && plan.author_id === practitionerId(who), 'unsigned_plan_not_found', 404)
  const link = token()
  await commit(db, who, [
    guard(db, `EXISTS(SELECT 1 FROM bm_plans_of_care WHERE ${pendingPlan})`, plan.id, plan.version),
    stmt(db, 'UPDATE bm_plans_of_care SET sign_token_hash=?,sign_token_expires_at=?,sent_at=?,version=version+1 WHERE id=?', await sha256(link), new Date(Date.now() + LINK_DAYS * 86400_000).toISOString(), now(), plan.id),
    audit(db, who, 'plan.resent', plan.client_id as string, plan.id as string),
  ])
  return { id: plan.id, token: link, physicianName: plan.physician_name, physicianEmail: plan.physician_email }
}

const physician = (plan: Data) => ({ email: plan.physician_email as string, role: 'referring physician' })
function physicianNpi(value: unknown) {
  const npi = String(value ?? '').trim()
  insist(!npi || /^\d{10}$/.test(npi), 'npi_is_10_digits')
  return npi || null
}

async function byToken(db: D1Database, link: string) {
  const plan = await one(db, `SELECT p.*,EXISTS(SELECT 1 FROM bm_chart_documents d WHERE d.signed_plan_id=p.id AND d.client_id=p.client_id) AS scan_filed
    FROM bm_plans_of_care p WHERE p.sign_token_hash=?`, await sha256(link))
  insist(plan, 'plan_not_found', 404)
  if (plan.status === 'sent' || plan.scan_filed) {
    insist(Date.parse(plan.sign_token_expires_at as string) > Date.now(), 'plan_not_found', 404)
  }
  return plan
}

/** What the physician's link shows; every opening is audited on the patient's file. */
export async function planView(db: D1Database, link: string) {
  const plan = await byToken(db, link)
  if (plan.scan_filed) return { status: plan.status, scanFiled: true }
  if (plan.status === 'sent') await commit(db, null, [audit(db, physician(plan), 'plan.opened', plan.client_id as string, plan.id as string)])
  const zone = (await one(db, 'SELECT time_zone FROM bm_settings WHERE id=1'))!.time_zone
  return { timeZone: zone, status: plan.status, physicianName: plan.physician_name, certifiedAt: plan.certified_at, certifierName: plan.certifier_name, content: plan.status === 'sent' ? JSON.parse(plan.content as string) : null }
}

export async function certifyPlan(db: D1Database, link: string, input: Data) {
  const plan = await byToken(db, link)
  insist(plan.status === 'sent', 'plan_already_signed', 409)
  insist(input.attest === 'on' || input.attest === true, 'confirm_the_certification')
  const at = now()
  await commit(db, null, [
    guard(db, `EXISTS(SELECT 1 FROM bm_plans_of_care WHERE ${pendingPlan})`, plan.id, plan.version),
    stmt(db, "UPDATE bm_plans_of_care SET status='certified',certified_at=?,certifier_name=?,certifier_credentials=?,certifier_npi=?,version=version+1 WHERE id=?",
      at, text(input.name, 'name', 160), text(input.credentials, 'credentials', 40), physicianNpi(input.npi), plan.id),
    audit(db, physician(plan), 'plan.certified', plan.client_id as string, plan.id as string),
  ])
  return { id: plan.id, certifiedAt: at }
}

/** File the returned original and record its signature in one batch. */
export async function certifyPlanFromScan(db: D1Database, who: Actor, input: Data) {
  human(who)
  const practitioner = practitionerId(who)
  insist(practitioner && !supervised(who), 'only_treating_practitioners_file_signed_plans', 403)
  const clientId = text(input.clientId, 'client', 100), planId = text(input.id, 'plan', 100)
  const treating = `EXISTS(SELECT 1 FROM bm_appointments a JOIN bm_staff s ON s.id=a.practitioner_id
    JOIN bm_clients c ON c.id=a.client_id WHERE a.client_id=? AND s.id=? AND s.active=1 AND s.erased_at IS NULL
    AND s.role='practitioner' AND c.erased_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM bm_staff_access x WHERE x.staff_id=s.id AND x.kind IN ('assistant','student','fellow')))`
  insist(await one(db, 'SELECT 1 WHERE '+treating, clientId, practitioner), 'client_not_found', 404)
  const plan = await one(db, `SELECT p.status,p.version,r.episode_id FROM bm_plans_of_care p LEFT JOIN bm_episode_records r
    ON r.record_kind='plan' AND r.record_id=p.id AND r.client_id=p.client_id WHERE p.id=? AND p.client_id=?`, planId, clientId)
  insist(plan, 'plan_not_found', 404)
  insist(plan.status === 'sent', 'plan_already_signed', 409)
  const episodeId = optional(input.episodeId, 'episode', 100)
  insist(episodeId === plan.episode_id, 'plan_episode_changed_refresh_and_retry', 409)
  insist(input.attest === 'on' || input.attest === true, 'confirm_the_signed_plan_matches')
  const name = text(input.name, 'name', 160), signedOn = day(input.signedOn, 'signature_date')
  const credentials = optional(input.credentials, 'credentials', 40), npi = physicianNpi(input.npi)
  const at = now(), zone = (await one(db, 'SELECT time_zone FROM bm_settings WHERE id=1'))!.time_zone
  insist(signedOn <= hostDateAt(new Date(at), zone), 'signature_date_is_in_the_future')
  const upload = await attachment(input)
  insist(upload, 'choose_a_signed_plan_scan')
  await commit(db, who, [
    guard(db, treating, clientId, practitioner),
    guard(db, `EXISTS(SELECT 1 FROM bm_plans_of_care WHERE ${pendingPlan} AND client_id=?)
      AND (SELECT episode_id FROM bm_episode_records WHERE record_kind='plan' AND record_id=? AND client_id=?) IS ?`,
    planId, plan.version, clientId, planId, clientId, episodeId),
    stmt(db, "UPDATE bm_plans_of_care SET status='certified',certified_at=?,certifier_name=?,certifier_credentials=?,certifier_npi=?,version=version+1 WHERE id=?",
      at, name, credentials, npi, planId),
    chartDocumentWrite(db, who, clientId, upload, { title: 'Returned signed plan of care', kind: 'signed_plan', date: signedOn, search: name, signedPlanId: planId }),
    audit(db, who, 'chart.document_uploaded', clientId, upload.id),
    audit(db, who, 'plan.certified', clientId, planId, 'signed scan'),
  ])
  return { id: planId, clientId, documentId: upload.id, certifiedAt: at }
}

/** Plans on a file: content for the owner and the client's practitioners, status and dates for reception. */
export async function plansFor(db: D1Database, who: Actor, clientId: string) {
  const clinical = who.role === 'owner' || !!practitionerId(who)
  return (await rows(db, `SELECT p.*,d.id AS scan_id,d.document_date AS signed_on FROM bm_plans_of_care p
    LEFT JOIN bm_chart_documents d ON d.signed_plan_id=p.id AND d.client_id=p.client_id WHERE p.client_id=? ORDER BY p.created_at DESC`, clientId)).map(p => ({
    id: p.id, authorId: p.author_id, status: p.status, sentAt: p.sent_at, createdAt: p.created_at, physicianName: p.physician_name, physicianEmail: p.physician_email,
    certifiedAt: p.certified_at, certifierName: p.certifier_name, certifierCredentials: p.certifier_credentials, certifierNpi: p.certifier_npi,
    signedOn: p.signed_on, signedScanId: clinical ? p.scan_id : null,
    therapistName: p.therapist_name, therapistCredentials: p.therapist_credentials, mine: p.author_id === practitionerId(who), linkExpiresAt: p.sign_token_expires_at,
    content: clinical ? JSON.parse(p.content as string) : null, sha256: p.content_sha256,
  }))
}
