import type { Bindings } from '../../auth.server'
import { requireBaa } from '../domain/readiness'
import { DomainError, insist, sha256, type Actor, type Data } from '../domain/model'
import { portalPatient } from '../portal/auth'
import { takeAddressRate, takePatientRate } from '../public-rates'
import { renderVideo } from '../ui'
import { clinicianVisit, closesAt, joinVideo, opensAt, startVideo, videoIce, videoPatientVisit, videoRelayConfigured, videoSessionVisit, videoSignal } from './rooms'

const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }
const privateToken = /^[A-Za-z0-9_-]{43}$/
const bodyLimit = 36_000

function requireVideoMethod(request: Request) {
  insist(request.method === 'GET' || request.method === 'POST', 'Method not allowed.', 405)
}

async function relayRequired(env: Bindings) {
  const configured = videoRelayConfigured(env)
  if (configured) await requireBaa(env.DB, 'video')
  return configured
}

async function videoInput(request: Request): Promise<Data> {
  insist(request.headers.get('content-type')?.split(';')[0] === 'application/json' && request.body, 'Expected video connection data.', 415)
  const reader = request.body.getReader(), decoder = new TextDecoder()
  let count = 0, raw = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    count += value.byteLength
    if (count > bodyLimit) {
      await reader.cancel()
      throw new DomainError('Video connection data is too large.', 413)
    }
    raw += decoder.decode(value, { stream: true })
  }
  let input: unknown
  try { input = JSON.parse(raw + decoder.decode()) } catch { throw new DomainError('Invalid video connection data.') }
  insist(input && typeof input === 'object' && !Array.isArray(input), 'Invalid video connection data.')
  return input as Data
}

async function refusal(request: Request, error: unknown) {
  const status = error instanceof DomainError ? error.status : 500
  const text = status === 409 && (error as Error).message === 'changed_refresh_and_retry'
    ? 'The room changed or is already in use.'
    : error instanceof DomainError ? error.message : 'Video visit unavailable.'
  if (request.method === 'GET') return renderVideo({ notice: status === 401 ? 'Open the video visit through your private link or sign in.' : text }, status)
  return Response.json({ error: text }, { status, headers })
}

export async function clinicianVideoResponse(request: Request, env: Bindings, who: Actor, id: string) {
  try {
    requireVideoMethod(request)
    const visit = await clinicianVisit(env.DB, who, id)
    const path = new URL(request.url).pathname
    if (request.method === 'GET') {
      const opens = opensAt(visit), now = Date.now()
      if (now < +opens) return renderVideo({ clinician: true, notice: 'The video room opens 30 minutes before the appointment.' })
      if (now >= +closesAt(visit)) return renderVideo({ clinician: true, notice: 'The video room has closed.' }, 410)
      return renderVideo({ clinician: true, path, ice: await videoIce(env, visit) })
    }
    const input = await videoInput(request)
    const relay = input.action !== 'leave' && await relayRequired(env)
    const result = input.action === 'start' ? await startVideo(env.DB, who, visit, input, relay) : await videoSignal(env.DB, who, visit, '', input)
    return Response.json(result, { headers })
  } catch (error) { return refusal(request, error) }
}

export async function patientVideoResponse(request: Request, env: Bindings, path: string) {
  try {
    requireVideoMethod(request)
    insist(request.method !== 'POST' || (request.headers.get('origin') === env.AUTH_ORIGIN && request.headers.get('sec-fetch-site') !== 'cross-site'),
      'Open this page again before submitting.', 403)
    insist(await takeAddressRate(env, request, 'video'), 'Too many requests. Try again later.', 429)
    const [, kind, key] = path.match(/^\/portal\/video\/(link|reminder|appointment|session)\/([A-Za-z0-9_-]{20,64})$/) ?? []
    insist(key && (kind === 'appointment' || kind === 'session' || (kind === 'reminder' ? key.length === 32 : privateToken.test(key))), 'Video visit unavailable.', 404)
    const input = request.method === 'POST' ? await videoInput(request) : null
    if (kind === 'session') {
      insist(input && typeof input.token === 'string' && privateToken.test(input.token), 'Video visit unavailable.', 404)
      const hash = await sha256(input.token), visit = await videoSessionVisit(env.DB, key, hash)
      insist(await takePatientRate(env, 'video', { id: visit.client_id, email: visit.email }), 'Too many requests. Try again later.', 429)
      if (input.action !== 'leave') await relayRequired(env)
      return Response.json(await videoSignal(env.DB, null, visit, hash, input), { headers })
    }
    insist(kind === 'link' || kind === 'reminder' || kind === 'appointment', 'Video visit unavailable.', 404)
    const door = { kind: kind as 'link' | 'reminder' | 'appointment', key, ...(kind === 'appointment' ? { patient: await portalPatient(env.DB, request) } : {}) }
    const visit = await videoPatientVisit(env.DB, door)
    insist(await takePatientRate(env, 'video', { id: visit.client_id, email: visit.email }), 'Too many requests. Try again later.', 429)
    if (input) {
      insist(input.action === 'join', 'Unknown video action.')
      const ice = await videoIce(env, visit)
      return Response.json({ ...await joinVideo(env.DB, door, visit, input, ice.length > 0), ice }, { headers })
    }
    if (Date.now() < +opensAt(visit)) return renderVideo({ notice: 'The video room opens 30 minutes before your appointment. Return here when it is time to join.' })
    return renderVideo({ path })
  } catch (error) { return refusal(request, error) }
}
