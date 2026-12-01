import type { Bindings } from '../../auth.server'
import { audit, commit, DomainError, guard, id, insist, one, practitionerId, sha256, type Actor } from '../domain/model'
import { loopbackModelUrl, type ScribeConfig } from './model'

export const RECORDING_PATH = '/api/balm/scribe/recording'
export const MAX_AUDIO_BYTES = 24_000_000
export const MAX_RECORDING_MS = 60 * 60_000
export const AUDIO_FORMATS = {
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
} as const

const covered = "SELECT id FROM bm_baa_records WHERE processor='scribe' AND revoked_at IS NULL AND provider=?"
const consented = 'note.recording_consented'
const submitted = 'note.recording_submitted'
const activeConsent = `EXISTS (SELECT 1 FROM bm_audit WHERE action=? AND client_id=? AND subject_id=? AND detail=? AND actor_email=? AND at>=?)
  AND NOT EXISTS (SELECT 1 FROM bm_audit WHERE action=? AND client_id=? AND subject_id=? AND detail=?)`
type Visit = { id: string; clientId: string; template: string }
export type LocalAgreement = { origin: string; id: string }
type Setup = { origin: string; endpoint: string; baaId: string; revision: string }

export const localBaa = (db: D1Database, origin: string) => one<{ id: string }>(db, `${covered} ORDER BY recorded_at, id LIMIT 1`, origin)
export const localBaaLine = (origin: string) => `Record the scribe BAA with ${origin} as its provider and account in Clinic readiness.`
export const localBaaGuard = (db: D1Database, origin: string, baaId: string) => guard(db, `EXISTS (${covered} AND id=?)`, origin, baaId)

export function recordingClinician(who: Actor) {
  return who.role !== 'agent' && practitionerId(who) && !['assistant', 'student', 'fellow'].includes(who.staffKind ?? '')
}

export function recordingSetup(env: Bindings, config: ScribeConfig, revision: string, agreement: LocalAgreement | null): Setup | { endpoint?: never; line: string } {
  const url = loopbackModelUrl(config.endpoint)
  if (env.AUTH_LOCAL !== 'true' || env.RER_DEMO === '1' || config.provider !== 'openai' || !url ||
      !url.pathname.endsWith('/chat/completions') || url.search || url.hash) {
    return { line: 'Recording requires a local OpenAI-compatible scribe with a transcription endpoint.' }
  }
  if (agreement?.origin !== url.origin) return { line: localBaaLine(url.origin) }
  url.pathname = url.pathname.replace(/\/chat\/completions$/, '/audio/transcriptions')
  return { origin: url.origin, endpoint: url.href, baaId: agreement.id, revision }
}

export function recordingGuards(db: D1Database, who: Actor, visit: Visit, setup: Setup) {
  return [localBaaGuard(db, setup.origin, setup.baaId), guard(db, `EXISTS (
    SELECT 1 FROM bm_scribe WHERE id=1 AND updated_at=? AND check_ok=1) AND EXISTS (
    SELECT 1 FROM bm_appointments a JOIN bm_staff s ON s.id=a.practitioner_id
    LEFT JOIN bm_staff_access r ON r.staff_id=s.id
    JOIN bm_clients c ON c.id=a.client_id AND c.erased_at IS NULL
    WHERE a.id=? AND a.client_id=? AND a.status NOT IN ('cancelled','no_show') AND s.id=?
      AND s.active=1 AND s.erased_at IS NULL AND s.role='practitioner' AND s.version=?
      AND COALESCE(r.kind,s.role) NOT IN ('assistant','student','fellow'))`,
  setup.revision, visit.id, visit.clientId, who.staffId, who.staffVersion)]
}

// Keep the consent evidence in the archive without restoring recording authority.
function consentDetail(who: Actor, visit: Visit, setup: Setup, recordingId: string) {
  insist(who.sessionId, 'a_clinician_session_is_required', 403)
  return sha256(JSON.stringify([recordingId, who.sessionId, who.staffId, who.staffVersion, visit.template, setup.baaId, setup.revision]))
}

export async function recordConsent(env: Bindings, who: Actor, visit: Visit, setup: Setup) {
  const recordingId = id()
  const detail = await consentDetail(who, visit, setup, recordingId)
  await commit(env.DB, who, [
    ...recordingGuards(env.DB, who, visit, setup),
    audit(env.DB, who, consented, visit.clientId, visit.id, detail),
  ])
  return { recordingId }
}

function consentValues(who: Actor, visit: Visit, detail: string) {
  return [consented, visit.clientId, visit.id, detail, who.email,
    new Date(Date.now() - MAX_RECORDING_MS - 15 * 60_000).toISOString(), submitted, visit.clientId, visit.id, detail]
}

export async function requireRecordingConsent(db: D1Database, who: Actor, visit: Visit, setup: Setup, recordingId: unknown) {
  insist(typeof recordingId === 'string' && recordingId.length === 36, 'fresh_recording_consent_required', 409)
  const detail = await consentDetail(who, visit, setup, recordingId)
  insist(await one(db, `SELECT 1 WHERE ${activeConsent}`, ...consentValues(who, visit, detail)), 'fresh_recording_consent_required', 409)
  return detail
}

/** Authorize before buffering and atomically consume consent before contacting the model. */
export async function acceptAudio(env: Bindings, who: Actor, visit: Visit, setup: Setup, request: Request) {
  const db = env.DB
  const detail = await requireRecordingConsent(db, who, visit, setup, request.headers.get('x-balm-recording'))
  const audio = await readAudio(request)
  await commit(db, who, [
    guard(db, activeConsent, ...consentValues(who, visit, detail)), ...recordingGuards(db, who, visit, setup),
    audit(db, who, submitted, visit.clientId, visit.id, detail),
  ])
  return audio
}

async function readAudio(request: Request) {
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  insist(type && Object.hasOwn(AUDIO_FORMATS, type), 'unsupported_audio_format', 415)
  insist(Number(request.headers.get('content-length') ?? 0) <= MAX_AUDIO_BYTES, 'recording_too_large', 413)
  const reader = request.body?.getReader()
  insist(reader, 'recording_is_empty')
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_AUDIO_BYTES) {
        await reader.cancel()
        insist(false, 'recording_too_large', 413)
      }
      parts.push(value)
    }
  } finally { reader.releaseLock() }
  insist(size > 0, 'recording_is_empty')
  return new File(parts, `visit.${AUDIO_FORMATS[type as keyof typeof AUDIO_FORMATS]}`, { type })
}

/** Audio lives in the request and this loopback call only. Never surface provider error bodies. */
export async function transcribeRecording(endpoint: string, key: string, audio: File) {
  const body = new FormData()
  body.set('file', audio)
  body.set('model', 'whisper-1')
  let result: { text?: unknown } | null
  try {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(180_000),
      headers: { authorization: `Bearer ${key}` }, body,
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new DomainError('The local transcription server could not transcribe this recording.', 424)
    }
    result = await response.json() as { text?: unknown } | null
  } catch (error) {
    if (error instanceof DomainError) throw error
    throw new DomainError('The local transcription server did not return a transcript.', 424)
  }
  insist(typeof result?.text === 'string' && result.text.trim(), 'No speech was transcribed.', 424)
  return result.text
}
