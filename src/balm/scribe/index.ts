import { baaBlock, requireBaa } from '../domain/readiness'
import { noteChargeCatalog, resolveChargeCatalog } from '../codesets/charge-catalog'
import { resolveTemplate } from '../charting/template-catalog'
// The scribe: the owner enters the install's own model key on the Clinic page
// (sealed at rest, never sent back to a browser); a practitioner gives the visit's
// dictation or bullet points and gets an unsigned draft note to review and sign.
// Without a key the scribe says so and drafts nothing; RER Managed hosting has
// no outbound connection for providers yet, so there it says that in one line.
import type { Bindings } from '../../auth.server'
import { template, type Template } from '../charting/templates'
import { audit, commit, human, insist, need, now, one, optional, practitionerId, text, type Actor, type Data } from '../domain/model'
import { createNote, ownAppointment } from '../domain/notes'
import { clientVisible } from '../domain/clients'
import { DEFAULTS, draftNote, ScribeError, type Provider, type ScribeConfig } from './model'
import { acceptAudio, recordConsent, recordingClinician, recordingGuard, recordingSetup, requireRecordingConsent, transcribeRecording } from './recording'
import { seal, unseal } from './seal'

const PURPOSE = 'scribe-model-key'
export const MANAGED_LINE = 'The scribe is not available yet on RER Managed hosting: it has no outbound connection to AI providers. It works on a self-hosted install.'
export const MISSING_LINE = 'Add a key to use the scribe.'

/** RER Managed relays mail through RER and sets an installation beside a remote management origin. */
export function managed(env: Bindings) {
  if (String(env.MAIL_PROVIDER) === 'rer') return true
  if (!env.RER_INSTALLATION_ID || !env.RER_MANAGEMENT_ORIGIN) return false
  try { return !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(env.RER_MANAGEMENT_ORIGIN).hostname) } catch { return true }
}

type State = { config: ScribeConfig; checked: boolean } | { line: string }

async function scribeState(env: Bindings): Promise<State> {
  if (managed(env)) return { line: MANAGED_LINE }
  const baa = await baaBlock(env.DB, 'scribe')
  if (baa) return { line: baa }
  const row = await one(env.DB, 'SELECT * FROM bm_scribe WHERE id=1')
  if (!row) return { line: MISSING_LINE }
  const key = await unseal(env.SESSION_SECRET, PURPOSE, row.key_sealed as string)
  if (!key) return { line: 'The saved key cannot be opened on this install. Add a key to use the scribe.' }
  return { config: { provider: row.provider as Provider, endpoint: row.endpoint as string, model: row.model as string, key, workspace: row.workspace as string }, checked: row.check_ok === 1 }
}

/** The install's own model for other wording (the case agent's letters): its settings and whether its test passed, or the one line why not. */
export const installModel = (env: Bindings) => scribeState(env)

/** Ready means a key is saved and its last test drafted the sample correctly. */
const UNTESTED_LINE = 'The scribe is set up but its test has not passed yet. The owner can test it in Clinic → Scribe.'

/** What pages show: ready or the one line why not; the owner also sees the saved settings and last test without the key. */
export async function scribeStatus(env: Bindings, who: Actor) {
  const state = await scribeState(env)
  const saved = who.role === 'owner' ? await one(env.DB, 'SELECT provider,endpoint,model,workspace,key_hint,updated_by,updated_at,checked_at,check_ok,check_message FROM bm_scribe WHERE id=1') : null
  const ready = 'config' in state && !!state.checked
  const recording = 'config' in state && state.checked && (who.role === 'owner' || recordingClinician(who)) ? await recordingSetup(env, state.config) : null
  return { ready, line: 'line' in state ? state.line : ready ? null : UNTESTED_LINE, managed: managed(env), saved, defaults: DEFAULTS,
    recording: recording && { ready: 'endpoint' in recording, line: recording.line ?? null } }
}

async function save(env: Bindings, who: Actor, input: Data) {
  need(who, 'owner'); human(who)
  insist(!managed(env), 'scribe_not_available_on_managed_hosting', 409)
  await requireBaa(env.DB, 'scribe')
  const provider = input.provider
  insist(provider === 'anthropic' || provider === 'openai', 'choose_anthropic_or_an_openai_compatible_provider')
  const endpoint = optional(input.endpoint, 'endpoint', 300) ?? DEFAULTS[provider as Provider].endpoint
  // Loopback http is accepted only on a local install, for a model running on this computer.
  insist(/^https:\/\/[^\s/]+\/\S*$/.test(endpoint) || (env.AUTH_LOCAL === 'true' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\S*$/.test(endpoint)), 'the_endpoint_is_an_https_address')
  const model = optional(input.model, 'model', 120) ?? DEFAULTS[provider as Provider].model
  insist(model, 'enter_the_model_name_your_provider_gave_you')
  // Anthropic keys that are not scoped to one workspace name it in a header.
  const workspace = provider === 'anthropic' ? optional(input.workspace, 'workspace_id', 120) ?? '' : ''
  const current = await one(env.DB, 'SELECT key_sealed,key_hint FROM bm_scribe WHERE id=1')
  const entered = optional(input.key, 'api_key', 400)
  insist(entered || current, 'paste_the_api_key')
  const sealed = entered ? await seal(env.SESSION_SECRET, PURPOSE, entered) : current!.key_sealed
  const hint = entered ? '…' + entered.slice(-4) : current!.key_hint
  await commit(env.DB, who, [
    env.DB.prepare(`INSERT INTO bm_scribe(id,provider,endpoint,model,workspace,key_sealed,key_hint,updated_by,updated_at,checked_at,check_ok,check_message) VALUES(1,?,?,?,?,?,?,?,?,NULL,0,'')
      ON CONFLICT(id) DO UPDATE SET provider=excluded.provider,endpoint=excluded.endpoint,model=excluded.model,workspace=excluded.workspace,key_sealed=excluded.key_sealed,key_hint=excluded.key_hint,updated_by=excluded.updated_by,updated_at=excluded.updated_at,checked_at=NULL,check_ok=0,check_message=''`)
      .bind(provider, endpoint, model, workspace, sealed, hint, who.email, now()),
    audit(env.DB, who, 'scribe.saved', null, null, `${provider} ${model}${entered ? ', key changed' : ''}`),
  ])
  // Saving tests at once, so the owner sees whether the scribe works without another step.
  return { saved: true, ...await check(env, who) }
}

async function remove(env: Bindings, who: Actor) {
  need(who, 'owner'); human(who)
  await commit(env.DB, who, [env.DB.prepare('DELETE FROM bm_scribe WHERE id=1'), audit(env.DB, who, 'scribe.removed', null)])
  return { removed: true }
}

// Made-up dictation: the check sends nothing from the clinic's records.
const SAMPLE = 'Pt reports L knee 3/10 after stairs, doing HEP daily. Ther ex 23 min: quad sets, SLR 3x10, step-ups 2x12 6 in. Manual 10 min patellar mobs grade III. Flexion 120 deg, up from 115. Tolerated well. Progress step height next visit.'

async function check(env: Bindings, who: Actor) {
  need(who, 'owner'); human(who)
  const state = await scribeState(env)
  if (!('config' in state)) return { ok: false, message: state.line }
  let ok = false, message
  try {
    const draft = await draftNote(state.config, template('pt.daily')!, 45, SAMPLE, await resolveChargeCatalog(env.DB))
    const minutes = Object.fromEntries(draft.charges.map(c => [c.code, c.minutes]))
    ok = minutes['97110'] === 23 && minutes['97140'] === 10 && !!draft.sections.subjective
    message = `${ok ? 'It drafted the sample note' : 'The model answered, but misread the sample note. Try a stronger model'}: ${draft.charges.map(c => `${c.code} ${c.minutes} min`).join(', ') || 'no codes'}; subjective "${draft.sections.subjective.slice(0, 80)}".`
  } catch (e) {
    message = e instanceof ScribeError ? e.message : 'The AI model could not be reached.'
  }
  await commit(env.DB, who, [
    env.DB.prepare('UPDATE bm_scribe SET checked_at=?,check_ok=?,check_message=? WHERE id=1').bind(now(), ok ? 1 : 0, message),
    audit(env.DB, who, 'scribe.checked', null, null, ok ? 'passed' : 'failed'),
  ])
  return { ok, message }
}

async function draftContext(env: Bindings, who: Actor, input: Data) {
  human(who)
  insist(practitionerId(who), 'only_practitioners_write_notes', 403)
  const client = await clientVisible(env.DB, who, input.clientId)
  const appointment = await ownAppointment(env.DB, who, client.id as string, input.appointmentId)
  insist(appointment, 'choose_the_visit')
  const t = await resolveTemplate(env.DB, input.template || appointment.note_template)
  insist(t, 'choose_a_template')
  return { visit: { id: appointment.id as string, clientId: client.id as string }, status: appointment.status, t }
}

async function checkedConfig(env: Bindings) {
  const state = await scribeState(env)
  insist('config' in state, ('line' in state ? state.line : MISSING_LINE).replace(/\W+/g, '_').replace(/^_|_$/g, '').toLowerCase(), 409)
  insist(state.checked, 'the_scribe_has_not_passed_its_test', 409)
  return state.config
}

async function recordingContext(env: Bindings, who: Actor, input: Data) {
  insist(recordingClinician(who), 'only_treating_clinicians_record_visits', 403)
  const context = await draftContext(env, who, input)
  insist(context.status !== 'cancelled', 'cancelled_visits_cannot_be_recorded', 409)
  const config = await checkedConfig(env)
  const setup = await recordingSetup(env, config)
  insist(setup.endpoint, setup.line ?? 'local_recording_is_unavailable', 409)
  return { ...context, config, origin: setup.origin, endpoint: setup.endpoint }
}

async function startRecording(env: Bindings, who: Actor, input: Data) {
  insist(input.consent === true, 'patient_recording_consent_required', 409)
  const { visit, origin } = await recordingContext(env, who, input)
  return recordConsent(env, who, visit, origin)
}

export async function draftRecording(env: Bindings, who: Actor, input: Data, request: Request) {
  const { visit, t, config, origin, endpoint } = await recordingContext(env, who, input)
  const transcript = await transcribeRecording(endpoint, config.key, await acceptAudio(env, who, visit, origin, request))
  const current = await checkedConfig(env)
  insist(current.endpoint === config.endpoint && current.model === config.model && current.key === config.key &&
    current.provider === config.provider && (await recordingSetup(env, current)).endpoint, 'local_recording_configuration_changed', 409)
  // Recheck live authority before sending the transcript and again when storing the draft.
  await commit(env.DB, who, [recordingGuard(env.DB, who, visit, origin)])
  return saveDraft(env, who, visit, t, config, text(transcript, 'transcript', 100_000), [recordingGuard(env.DB, who, visit, origin)])
}

/** Drafts from typed dictation or a local transcript. Both use the existing unsigned note workflow. */
async function saveDraft(env: Bindings, who: Actor, visit: { id: string; clientId: string }, t: Template, config: ScribeConfig, dictation: string, guards: D1PreparedStatement[] = []) {
  const minutes = (await one<{ m: number }>(env.DB, 'SELECT s.duration_minutes AS m FROM bm_appointments a JOIN bm_services s ON s.id=a.service_id WHERE a.id=?', visit.id))!.m
  let result
  try { result = await draftNote(config, t, minutes, dictation, (await noteChargeCatalog(env.DB, visit.id)).items) }
  catch (e) {
    if (guards.length) insist(false, 'The local scribe could not draft the note.', 424)
    insist(false, (e instanceof ScribeError ? e.message : 'The AI model could not be reached.').replace(/\W+/g, '_').replace(/^_|_$/g, '').toLowerCase(), 424)
  }
  const note = await createNote(env.DB, who, { clientId: visit.clientId, appointmentId: visit.id, template: t.key, sections: result!.sections, charges: result!.charges }, 'scribe', result!.note, null, guards)
  return { ...note, scribeNote: result!.note }
}

export async function scribeCommand(env: Bindings, who: Actor, name: string, input: Data) {
  if (name === 'scribe.save') return save(env, who, input)
  if (name === 'scribe.remove') return remove(env, who)
  if (name === 'scribe.check') return check(env, who)
  if (name === 'scribe.recording.start') return startRecording(env, who, input)
  if (name === 'scribe.recording.check') {
    const { visit } = await recordingContext(env, who, input)
    await requireRecordingConsent(env.DB, who, visit, input.recordingId)
    return { active: true }
  }
  insist(name === 'note.scribe', 'unknown_command', 404)
  const { visit, t } = await draftContext(env, who, input)
  const dictation = text(input.dictation, 'dictation', 20_000)
  return saveDraft(env, who, visit, t, await checkedConfig(env), dictation)
}
