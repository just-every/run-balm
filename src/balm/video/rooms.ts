import type { Bindings } from '../../auth.server'
import { audit, commit, DomainError, guard, insist, now, one, practitionerId, sha256, stmt, type Actor, type Data } from '../domain/model'
import { requireBaa } from '../domain/readiness'
import { usStates } from '../domain/us-clinic'
import { patientActor, portalGuard, portalToken, type Patient } from '../portal/auth'
import { guardianActor } from '../portal/guardians'
import { videoReminderLink } from '../reminders/replies'

const grace = 30 * 60_000
const lease = 45_000
const recent = () => new Date(Date.now() - lease).toISOString()
const providerIsLive = `EXISTS(SELECT 1 FROM oa_sessions s
  JOIN oa_operators o ON o.id=s.operator_id JOIN bm_staff p ON p.id=a.practitioner_id AND lower(p.email)=lower(o.email)
  JOIN bm_staff_session_proofs proof ON proof.session_id=s.id JOIN bm_staff_security_policy policy ON policy.id=1
  WHERE s.id=r.clinician_session AND s.revoked_at IS NULL AND s.expires_at>unixepoch('subsec')*1000
    AND o.status='active' AND o.version=s.operator_version AND p.active=1 AND p.erased_at IS NULL AND p.role='practitioner'
    AND COALESCE((SELECT j.kind FROM bm_staff_access j WHERE j.staff_id=p.id),'practitioner') IN ('practitioner','supervisor')
    AND proof.last_seen_at+policy.idle_minutes*60000>unixepoch('subsec')*1000)`
const liveRoom = `r.expires_at>? AND r.clinician_seen_at>? AND (r.patient_seen_at IS NULL OR r.patient_seen_at>?)
  AND ${providerIsLive}`
const visitColumns = 'a.id,a.client_id,a.practitioner_id,a.start_at,a.end_at,c.email'
const visitFrom = `FROM bm_appointments a JOIN bm_clients c ON c.id=a.client_id
  JOIN bm_staff p ON p.id=a.practitioner_id`
const visitWhere = `WHERE a.visit_mode='video' AND a.status='booked' AND a.video_ended_at IS NULL AND c.erased_at IS NULL
    AND p.active=1 AND p.erased_at IS NULL AND p.role='practitioner'
    AND COALESCE((SELECT j.kind FROM bm_staff_access j WHERE j.staff_id=p.id),'practitioner') IN ('practitioner','supervisor')`
const visitQuery = `SELECT ${visitColumns} ${visitFrom} ${visitWhere}`
const roomQuery = `${visitFrom} JOIN bm_video_rooms r ON r.appointment_id=a.id ${visitWhere}`
const visitIsLive = `a.start_at<=? AND a.end_at>?`
const activeRelayBaa = "EXISTS(SELECT 1 FROM bm_baa_records WHERE processor='video' AND revoked_at IS NULL)"
const withinWindow = () => [new Date(Date.now() + grace).toISOString(), new Date(Date.now() - grace).toISOString()]
type Visit = { id: string; client_id: string; practitioner_id: string; start_at: string; end_at: string; email: string | null }
type PatientDoor = { kind: 'link' | 'reminder' | 'appointment'; key: string; patient?: Patient }
export const videoConsentVersion = 'balm-video-v1'
export const videoConsentText = 'I agree to receive care by video for this visit. I can leave the call or ask my clinician to stop at any time.'

export async function clinicianVisit(db: D1Database, who: Actor, id: string) {
  const visit = await one<Visit>(db, `${visitQuery} AND a.id=? AND a.practitioner_id=?`, id, practitionerId(who) ?? '')
  insist(visit && who.sessionId && (who.staffKind === 'practitioner' || who.staffKind === 'supervisor'), 'Video visit unavailable.', 404)
  return visit
}

function patientDoorQuery(door: PatientDoor, hash: string) {
  switch (door.kind) {
    case 'appointment':
      return { sql: 'a.id=? AND a.client_id=?', values: [door.key, door.patient?.clientId ?? ''] }
    case 'reminder':
      return { sql: `a.id IN (SELECT id FROM (${videoReminderLink}))`, values: [hash, hash] }
    case 'link':
      return { sql: 'EXISTS(SELECT 1 FROM bm_video_rooms r WHERE r.appointment_id=a.id AND r.invite_hash=? AND r.patient_hash IS NULL AND r.expires_at>? AND r.clinician_seen_at>?)', values: [hash, now(), recent()] }
  }
}

export async function videoPatientVisit(db: D1Database, door: PatientDoor) {
  const authority = patientDoorQuery(door, await sha256(door.key))
  const visit = await one<Visit>(db, `${visitQuery} AND a.end_at>? AND ${authority.sql}`, withinWindow()[1], ...authority.values)
  insist(visit, 'Video visit unavailable.', 404)
  return visit
}

export const opensAt = (visit: Visit) => new Date(Date.parse(visit.start_at) - grace)
export const closesAt = (visit: Visit) => new Date(Date.parse(visit.end_at) + grace)
const signalAccess = (visit: Visit, who: Actor | null, hash: string) => ({
  sql: `a.id=? AND ${visitIsLive} AND ${who ? 'r.clinician_session=? AND a.practitioner_id=?' : 'r.patient_hash=?'} AND ${liveRoom}`,
  values: [visit.id, ...withinWindow(), ...(who ? [who.sessionId, practitionerId(who)] : [hash]), now(), recent(), recent()],
})

export async function videoSessionVisit(db: D1Database, id: string, hash: string) {
  const visit = await one<Visit>(db, `SELECT ${visitColumns} ${roomQuery} AND a.id=? AND r.patient_hash=? AND ${liveRoom}`, id, hash, now(), recent(), recent())
  insist(visit, 'Video visit unavailable.', 404)
  return visit
}

export async function expireVideoRooms(db: D1Database, at: number = Date.now(), appointmentId?: string) {
  const time = new Date(at).toISOString(), since = new Date(at - lease).toISOString()
  const scope = appointmentId ? ' AND r.appointment_id=?' : ''
  const expired = `SELECT r.appointment_id FROM bm_video_rooms r JOIN bm_appointments a ON a.id=r.appointment_id
    WHERE (r.expires_at<=? OR r.clinician_seen_at<=? OR r.patient_seen_at<=? OR NOT ${providerIsLive})${scope}`
  const args = [time, since, since, ...(appointmentId ? [appointmentId] : [])]
  await commit(db, null, [
    stmt(db, `UPDATE bm_appointments SET video_ended_at=MIN(?,(SELECT MIN(r.expires_at, strftime('%Y-%m-%dT%H:%M:%fZ', MIN(r.clinician_seen_at,r.patient_seen_at), '+45 seconds')) FROM bm_video_rooms r WHERE r.appointment_id=bm_appointments.id)),version=version+1
      WHERE video_started_at IS NOT NULL AND video_ended_at IS NULL AND id IN (${expired})`, time, ...args),
    stmt(db, `DELETE FROM bm_video_rooms WHERE appointment_id IN (${expired})`, ...args),
  ])
}

function sdp(value: unknown) {
  insist(typeof value === 'string' && value.length <= 16_000 && value.startsWith('v=0\r\n'), 'Invalid video connection data.')
  return value
}

export async function startVideo(db: D1Database, who: Actor, visit: Visit, input: Data, relay: boolean) {
  const offer = sdp(input.sdp), at = now()
  const expires = closesAt(visit).toISOString()
  const invite = portalToken(), inviteHash = await sha256(invite)
  insist(at >= opensAt(visit).toISOString() && at < expires, 'The video room opens 30 minutes before the appointment.', 409)
  await expireVideoRooms(db, Date.now(), visit.id)
  await commit(db, who, [
    ...(relay ? [guard(db, activeRelayBaa)] : []),
    guard(db, `EXISTS(${visitQuery} AND a.id=? AND a.practitioner_id=? AND a.start_at=? AND a.end_at=? AND ${visitIsLive} AND a.video_started_at IS NULL)`, visit.id, practitionerId(who), visit.start_at, visit.end_at, ...withinWindow()),
    stmt(db, 'INSERT INTO bm_video_rooms(appointment_id,clinician_session,invite_hash,offer,clinician_seen_at,expires_at) VALUES(?,?,?,?,?,?)', visit.id, who.sessionId, inviteHash, offer, at, expires),
    audit(db, who, 'video.room_opened', visit.client_id, visit.id),
  ])
  return { invite: '/portal/video/link/' + invite }
}

export async function joinVideo(db: D1Database, door: PatientDoor, visit: Visit, input: Data, relay: boolean) {
  const at = now(), location = input.location, state = input.state
  insist(input.consent === true && (location === 'home' || location === 'away') && usStates.includes(state), 'Consent and your current location are required.')
  const authority = patientDoorQuery(door, await sha256(door.key))
  const allowed = `${roomQuery} AND a.id=? AND ${visitIsLive} AND ${authority.sql} AND ${liveRoom} AND r.patient_hash IS NULL AND a.video_started_at IS NULL`
  const values = [visit.id, ...withinWindow(), ...authority.values, at, recent(), recent()]
  const room = await one<{ offer: string | null }>(db, `SELECT r.offer ${allowed}`, ...values)
  insist(room?.offer, 'The clinician has not opened the room, or the patient seat is already in use.', 409)
  const token = portalToken()
  await commit(db, null, [
    ...(relay ? [guard(db, activeRelayBaa)] : []),
    ...(door.patient ? [portalGuard(db, door.patient)] : []),
    guard(db, `EXISTS(SELECT 1 ${allowed} AND r.offer=?)`, ...values, room.offer),
    stmt(db, 'UPDATE bm_video_rooms SET patient_hash=?,patient_seen_at=?,invite_hash=NULL WHERE appointment_id=?', await sha256(token), at, visit.id),
    stmt(db, 'UPDATE bm_appointments SET video_consent_at=?,video_consent_version=?,video_location=?,video_state=?,version=version+1 WHERE id=?', at, videoConsentVersion, location, state, visit.id),
    audit(db, door.patient ? guardianActor(door.patient) : patientActor, 'video.consented', visit.client_id, visit.id),
  ])
  return { offer: room.offer, token, session: '/portal/video/session/' + visit.id }
}

export async function videoSignal(db: D1Database, who: Actor | null, visit: Visit, hash: string, input: Data) {
  const access = signalAccess(visit, who, hash), at = now()
  const authorized = `${roomQuery} AND ${access.sql}`
  const confirmed = guard(db, `EXISTS(SELECT 1 ${authorized})`, ...access.values)
  const participant = who ?? patientActor
  switch (input.action) {
    case 'poll': {
      const seenAt = who ? 'clinician_seen_at' : 'patient_seen_at'
      await commit(db, who, [confirmed, stmt(db, `UPDATE bm_video_rooms SET ${seenAt}=MAX(${seenAt},?) WHERE appointment_id=?`, at, visit.id)])
      // The authorized query is repeated so a concurrent change cannot disclose a stale answer.
      const answer = who ? await one<{ answer: string | null }>(db, `SELECT r.answer ${authorized}`, ...access.values) : null
      return { answer: answer?.answer ?? null }
    }
    case 'answer': {
      insist(!who, 'Only the patient can answer the call.', 403)
      const answer = sdp(input.sdp)
      // An answer can be retried after a response is lost, including after the clinician consumes it.
      await commit(db, null, [confirmed, stmt(db, `UPDATE bm_video_rooms SET answer=CASE WHEN offer IS NOT NULL THEN ? END
        WHERE appointment_id=? AND ((offer IS NOT NULL AND (answer IS NULL OR answer=?))
          OR (offer IS NULL AND EXISTS(SELECT 1 FROM bm_appointments WHERE id=? AND video_started_at IS NOT NULL)))`,
      answer, visit.id, answer, visit.id), guard(db, 'changes()=1')])
      return {}
    }
    case 'connected': {
      insist(who, 'Only the clinician can record a connected visit.', 403)
      try {
        await commit(db, who, [
          confirmed,
          guard(db, 'EXISTS(SELECT 1 FROM bm_video_rooms WHERE appointment_id=? AND answer IS NOT NULL)', visit.id),
          stmt(db, 'UPDATE bm_appointments SET video_started_at=?,version=version+1 WHERE id=? AND video_started_at IS NULL AND video_consent_at IS NOT NULL', at, visit.id),
          guard(db, 'changes()=1'),
          stmt(db, 'UPDATE bm_video_rooms SET offer=NULL,answer=NULL WHERE appointment_id=?', visit.id),
          audit(db, who, 'video.connected', visit.client_id, visit.id),
        ])
      } catch (error) {
        // The original write already recorded the timestamp and audit entry.
        if (!(error instanceof DomainError && error.status === 409 && await one(db,
          `SELECT 1 ${authorized} AND a.video_started_at IS NOT NULL`, ...access.values))) throw error
      }
      return {}
    }
    case 'leave':
      await commit(db, who, [
        confirmed,
        stmt(db, 'UPDATE bm_appointments SET video_ended_at=?,version=version+1 WHERE id=? AND video_started_at IS NOT NULL AND video_ended_at IS NULL', at, visit.id),
        stmt(db, 'DELETE FROM bm_video_rooms WHERE appointment_id=?', visit.id),
        audit(db, participant, 'video.room_closed', visit.client_id, visit.id),
      ])
      return {}
    default:
      insist(false, 'Unknown video action.')
  }
}

export const videoRelayConfigured = (env: Bindings) => !!(env.BALM_VIDEO_TURN_URL || env.BALM_VIDEO_TURN_SECRET)

export async function videoIce(env: Bindings, visit: Visit): Promise<RTCIceServer[]> {
  if (!videoRelayConfigured(env)) return []
  insist(env.BALM_VIDEO_TURN_URL && /^turns?:[a-z\d.-]+(?::\d{1,5})?(?:\?transport=(udp|tcp))?$/i.test(env.BALM_VIDEO_TURN_URL) && env.BALM_VIDEO_TURN_SECRET,
    'The clinic’s video relay configuration needs attention.', 503)
  await requireBaa(env.DB, 'video')
  // coturn's shared secret stays on the server. Only an expiring credential goes to the browser.
  const encode = (value: string) => new TextEncoder().encode(value)
  const username = Math.floor(+closesAt(visit) / 1000) + ':' + portalToken()
  const key = await crypto.subtle.importKey('raw', encode(env.BALM_VIDEO_TURN_SECRET), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  const credential = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, encode(username)))))
  return [{ urls: env.BALM_VIDEO_TURN_URL, username, credential }]
}
