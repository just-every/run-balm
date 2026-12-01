import { insist, one, rows, type Data } from '../domain/model'
import { joinOwnWaitlist, leaveOwnWaitlist } from '../domain/waitlist'
import { patientActor, portalGuard, type Patient } from './auth'

export async function portalWaitlist(db: D1Database, patient: Patient) {
  if (patient.guardianEmail) return null
  const [client, entries, services, practitioners] = await Promise.all([
    one<{ email: string | null }>(db, 'SELECT email FROM bm_clients WHERE id=? AND erased_at IS NULL', patient.clientId),
    rows(db, `SELECT w.id,w.earliest_date,w.latest_date,w.preferred_weekdays,w.preferred_start_minute,w.preferred_end_minute,
      s.name AS service,p.name AS practitioner FROM bm_waitlist w
      JOIN bm_services s ON s.id=w.service_id LEFT JOIN bm_staff p ON p.id=w.practitioner_id
      WHERE w.client_id=? AND w.status='waiting' ORDER BY w.created_at,w.id`, patient.clientId),
    rows(db, 'SELECT id,name,duration_minutes FROM bm_services WHERE active=1 AND self_book_enabled=1 ORDER BY name,id'),
    rows(db, "SELECT id,name FROM bm_staff WHERE role='practitioner' AND active=1 AND erased_at IS NULL ORDER BY name,id"),
  ])
  return { canReceiveOffers: Boolean(client?.email), entries, services, practitioners }
}

export async function portalWaitlistAction(db: D1Database, patient: Patient, name: 'waitlist.add' | 'waitlist.remove', input: Data) {
  insist(!patient.guardianEmail, 'waitlist_patient_sign_in_required', 403)
  const authority = portalGuard(db, patient)
  if (name === 'waitlist.add') {
    await joinOwnWaitlist(db, patient.clientId, authority, input)
    return { redirect: '/portal/home?waitlistJoined=1#waitlist' }
  }
  await leaveOwnWaitlist(db, patientActor, patient.clientId, authority, input)
  return { redirect: '/portal/home?waitlistLeft=1#waitlist' }
}
