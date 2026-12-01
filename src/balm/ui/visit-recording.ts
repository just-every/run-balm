import { AUDIO_FORMATS, MAX_AUDIO_BYTES, MAX_RECORDING_MS, RECORDING_PATH } from '../scribe/recording'
import { h } from './shared'

export const visitRecording = (clientId: string, visitId: string, template: string) =>
  `<details data-visit-recording data-client="${h(clientId)}" data-visit="${h(visitId)}" data-template="${h(template)}"><summary>Record the visit</summary>
  <p class="help">Balm sends audio to the clinic’s local transcription server and discards its copy after transcription. Review the resulting unsigned note before signing. You can record up to 60 minutes.</p>
  <label class="check"><input type="checkbox" autocomplete="off" disabled data-consent><span>The patient agreed to record this visit for drafting their treatment note.</span></label>
  <div class="actions"><button type="button" disabled data-start>Start recording</button><button type="button" hidden data-finish>Stop and draft</button><button type="button" class="secondary" hidden data-discard>Discard recording</button></div>
  <p class="help" role="status" data-recording-status></p></details>`

export const visitRecordingScript = `(() => {
  const panel = document.querySelector('[data-visit-recording]')
  if (!panel) return
  const consent = panel.querySelector('[data-consent]')
  const start = panel.querySelector('[data-start]')
  const finish = panel.querySelector('[data-finish]')
  const discard = panel.querySelector('[data-discard]')
  const status = panel.querySelector('[data-recording-status]')
  const mime = typeof MediaRecorder !== 'undefined' &&
    ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'].find(type => MediaRecorder.isTypeSupported(type))
  if (!mime || !navigator.mediaDevices?.getUserMedia) {
    status.textContent = 'Recording requires a browser and a secure page with microphone access.'
    return
  }
  const visit = { clientId: panel.dataset.client, appointmentId: panel.dataset.visit, template: panel.dataset.template }
  const destination = ${JSON.stringify(RECORDING_PATH)} + '?' + new URLSearchParams(visit)
  let active = null

  function show(phase, message) {
    consent.disabled = phase !== 'idle'
    start.hidden = phase === 'recording' || phase === 'drafting'
    start.disabled = phase !== 'idle' || !consent.checked
    finish.hidden = phase !== 'recording'
    discard.hidden = phase !== 'recording' && phase !== 'starting'
    status.textContent = message
  }
  function release(state) {
    clearTimeout(state.timer)
    clearTimeout(state.checkTimer)
    state.stream?.getTracks().forEach(track => track.stop())
  }
  function reset(message) {
    const state = active
    active = null
    if (state) {
      state.controller.abort()
      if (state.recorder && state.recorder.state !== 'inactive') state.recorder.stop()
      release(state)
      state.parts.length = 0
    }
    consent.checked = false
    show('idle', message)
  }
  async function result(response) {
    const payload = await response.json().catch(() => null)
    if (!response.ok || !payload?.result) throw new Error(payload?.error || 'Balm could not complete the recording request.')
    return payload.result
  }
  async function command(state, name, input) {
    return result(await fetch('/api/balm/command', {
      method: 'POST', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([state.controller.signal, AbortSignal.timeout(10000)]),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, input: { ...visit, ...input } }),
    }))
  }
  // An active recording can outlast the staff idle timeout. Check live access
  // only while the mic is open, with no audio and no offline replay.
  function checkAgain(state) {
    state.checkTimer = setTimeout(async () => {
      try {
        await command(state, 'scribe.recording.check', { recordingId: state.id })
        if (active === state && state.recorder.state === 'recording') checkAgain(state)
      } catch (error) {
        if (active === state && state.recorder.state === 'recording') reset('Balm could not confirm recording access. Audio discarded.')
      }
    }, 30000)
  }
  async function draft(state) {
    release(state)
    if (active !== state) return
    if (!state.finishing) return reset('The microphone stopped unexpectedly. Audio discarded.')
    if (!state.bytes) return reset('No audio was captured. Start a new recording to try again.')
    show('drafting', 'Transcribing locally and drafting the note…')
    try {
      const type = state.recorder.mimeType.split(';')[0] || mime.split(';')[0]
      if (!${JSON.stringify(Object.keys(AUDIO_FORMATS))}.includes(type)) return reset('This browser produced an unsupported audio format.')
      const upload = fetch(destination, {
        method: 'POST', cache: 'no-store', redirect: 'error', signal: state.controller.signal,
        headers: { 'content-type': type, 'x-balm-recording': state.id },
        body: new Blob(state.parts, { type }),
      })
      state.parts.length = 0
      const note = await result(await upload)
      if (active !== state) return
      reset('Audio discarded. Opening the unsigned note…')
      location.assign('/app/clients/' + encodeURIComponent(visit.clientId) + '#note-' + encodeURIComponent(note.id))
    } catch (error) {
      if (active === state) reset(error.message + ' Audio discarded. Start a new recording to try again.')
    }
  }
  function stop(state) {
    if (state?.recorder?.state !== 'recording') return
    state.finishing = true
    show('drafting', 'Finishing the recording…')
    state.recorder.stop()
    release(state)
  }
  consent.addEventListener('change', () => show('idle', ''))
  start.addEventListener('click', async () => {
    if (active || !consent.checked) return
    const state = { controller: new AbortController(), parts: [], bytes: 0 }
    active = state
    show('starting', 'Recording consent and requesting microphone access…')
    try {
      const grant = await command(state, 'scribe.recording.start', { consent: true })
      if (active !== state) return
      state.id = grant.recordingId
      state.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (active !== state) return release(state)
      await command(state, 'scribe.recording.check', { recordingId: state.id })
      if (active !== state) return release(state)
      const recorder = new MediaRecorder(state.stream, { mimeType: mime, audioBitsPerSecond: 40000 })
      state.recorder = recorder
      recorder.addEventListener('dataavailable', event => {
        if (active !== state || !event.data.size) return
        state.bytes += event.data.size
        if (state.bytes > ${MAX_AUDIO_BYTES}) return reset('The recording reached its size limit and was discarded.')
        state.parts.push(event.data)
      })
      recorder.addEventListener('stop', () => draft(state), { once: true })
      recorder.addEventListener('error', () => {
        if (active === state) reset('The microphone stopped unexpectedly. Audio discarded.')
      }, { once: true })
      recorder.start(1000)
      state.timer = setTimeout(() => stop(state), ${MAX_RECORDING_MS})
      checkAgain(state)
      show('recording', 'Recording…')
    } catch (error) {
      if (active === state) reset(error.name === 'NotAllowedError' ? 'Microphone permission was denied.' : error.message || 'The microphone could not be opened.')
    }
  })
  finish.addEventListener('click', () => stop(active))
  discard.addEventListener('click', () => reset('Recording discarded.'))
  addEventListener('pagehide', () => reset(''))
  reset('')
})()`
