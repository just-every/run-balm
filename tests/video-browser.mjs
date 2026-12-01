import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { chromium } from '@playwright/test'
import { clinic } from './clinic.mjs'
import { harness } from './harness.mjs'
import { portalLogin } from './portal-billing.mjs'
import { prepareVideoClaim } from './video-journey.mjs'

const browserOptions = {
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
}
const turn = process.env.BALM_TEST_VIDEO_TURN_URL ? {
  BALM_VIDEO_TURN_URL: process.env.BALM_TEST_VIDEO_TURN_URL,
  BALM_VIDEO_TURN_SECRET: process.env.BALM_TEST_VIDEO_TURN_SECRET,
} : {}
const newPage = async (browser, origin, cookie) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  if (turn.BALM_VIDEO_TURN_URL) {
    await context.addInitScript(() => {
      const PeerConnection = window.RTCPeerConnection
      window.RTCPeerConnection = class extends PeerConnection {
        constructor(config) { super({ ...config, iceTransportPolicy: 'relay' }) }
      }
    })
  }
  if (cookie) {
    const separator = cookie.indexOf('=')
    await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin, secure: true }])
  }
  return context.newPage()
}

test('TELE-001: a calendar booking connects two browsers after private consent and exports a telehealth claim', { timeout: 120_000 }, async () => {
  const h = await harness({ browserHttps: true, auth: turn })
  let clinicianBrowser, patientBrowser
  try {
    await h.finishSetup()
    const { service, practitioners: [priya, sam] } = await clinic(h, ['Priya', 'Sam'])
    const trainee = await h.staff('Trainee', 'student', { supervisorId: priya.id, discipline: 'pt' })
    await h.cmd('staff.save', { id: priya.id, name: 'Priya Shah', email: priya.email, role: 'practitioner', credentials: 'PT', active: true })
    await h.cmd('pay.npi.save', { staffId: priya.id, npi: '1234567893' })
    const patient = await h.cmd('client.save', { firstName: 'Maya', lastName: 'Lee', dateOfBirth: '1988-04-02', email: 'maya@patient.example' })
    const other = await h.cmd('client.save', { firstName: 'Ada', lastName: 'Chen', email: 'ada@patient.example' })
    const room = await h.cmd('room.save', { name: 'Private room' })
    const equipment = await h.cmd('equipment.save', { name: 'Clinic camera' })
    await h.cmd('reminders.settings', { leadMinutes: '60', sms: false })

    clinicianBrowser = await chromium.launch(browserOptions)
    patientBrowser = await chromium.launch(browserOptions)
    const owner = await newPage(clinicianBrowser, h.origin, h.owner)
    const clinician = await newPage(clinicianBrowser, h.origin, priya.cookie)
    const patientPage = await newPage(patientBrowser, h.origin)
    const localStart = new Date(Math.floor(Date.now() / 300_000) * 300_000 + 10 * 3600_000).toISOString()
    const date = localStart.slice(0, 10), time = localStart.slice(11, 16)
    const schedule = '/app?date=' + date

    assert.equal((await owner.goto(h.origin + schedule)).status(), 200)
    const booking = owner.locator('#book form[action*="appointment.book"]')
    await booking.locator('[name=clientId]').selectOption(patient.id)
    await booking.locator('[name=practitionerId]').selectOption(priya.id)
    await booking.locator('[name=serviceId]').selectOption(service.id)
    await booking.locator('[name=roomId]').selectOption(room.id)
    await booking.locator('[name=equipmentId]').selectOption(equipment.id)
    await booking.locator('[name=visitMode]').selectOption('video')
    await booking.locator('[name=coverageChoice]').selectOption('unknown')
    await booking.locator('[name=time]').fill(time)
    assert.deepEqual(await booking.locator(':invalid').evaluateAll(fields => fields.map(field => field.name)), [])
    await Promise.all([
      owner.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      booking.getByRole('button', { name: 'Book visit', exact: true }).click(),
    ])
    await owner.getByText('Appointment booked.', { exact: true }).waitFor()
    const visit = (await h.state()).appointments.find(a => a.client_id === patient.id)
    assert.ok(visit)
    const { id: appointmentId } = visit
    const conflicting = { clientId: other.id, practitionerId: sam.id, serviceId: service.id, date, time, visitMode: 'video' }
    await h.cmd('appointment.book', { ...conflicting, roomId: room.id }, h.owner, 409)
    await h.cmd('appointment.book', { ...conflicting, equipmentId: equipment.id }, h.owner, 409)
    const refusedAssignment = await h.cmd('appointment.book', { ...conflicting, practitionerId: trainee.id }, h.owner, 409)
    assert.match(refusedAssignment.error, /practitioner or supervisor/)
    const refusedMove = await h.cmd('appointment.move', { id: appointmentId, practitionerId: trainee.id, date, time }, h.owner, 409)
    assert.match(refusedMove.error, /practitioner or supervisor/)

    const staffPath = '/api/balm/video/' + appointmentId, portalPath = '/portal/video/appointment/' + appointmentId
    assert.equal((await h.send(staffPath)).status, 401)
    assert.equal((await h.send(staffPath, undefined, h.owner)).status, 404, 'ownership alone does not grant access to the call')
    assert.equal((await h.send(staffPath, undefined, sam.cookie)).status, 404)
    const wrongMethod = await h.mf.dispatchFetch(h.origin + staffPath, {
      method: 'PUT', headers: { cookie: priya.cookie, origin: 'https://unrelated.example', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'start', sdp: 'v=0\r\n' }),
    })
    assert.equal(wrongMethod.status, 405)
    await wrongMethod.body.cancel()
    assert.equal((await h.send(portalPath)).status, 401)
    const foreignPatient = await portalLogin(h, 'ada@patient.example')
    assert.equal((await h.send(portalPath, undefined, foreignPatient)).status, 404)
    const patientCookie = await portalLogin(h, 'maya@patient.example')
    assert.ok((await h.send('/portal/home', undefined, patientCookie)).text.includes(portalPath))
    assert.equal((await h.send(portalPath, undefined, patientCookie)).status, 200)

    const clock = Date.parse(visit.start_at) - 3600_000
    await (await h.mf.getWorker()).scheduled({ scheduledTime: clock, cron: '* * * * *' })
    const reminder = h.mail.find(m => m.subject.startsWith('Appointment reminder') && m.text.includes('/portal/video/reminder/'))
    assert.ok(reminder, 'the real reminder includes an account-free join link')
    const reminderPath = new URL(reminder.text.match(/https?:\/\/[^\s]+\/portal\/video\/reminder\/[\w-]+/)[0]).pathname
    assert.equal((await h.send(reminderPath)).status, 200, 'the reminder allows video access after the scheduled start')

    const recordRelayBaa = () => h.cmd('readiness.baa.record', {
      processor: 'video', provider: 'Synthetic relay', plan: 'Covered hosting',
      reference: 'Synthetic test agreement', signedOn: '2026-09-01', attest: true,
    })
    let relayBaa
    if (turn.BALM_VIDEO_TURN_URL) {
      assert.equal((await h.send(staffPath, undefined, priya.cookie)).status, 409)
      assert.equal((await h.send(staffPath, { action: 'start', sdp: 'v=0\r\n' }, priya.cookie)).status, 409)
      relayBaa = await recordRelayBaa()
    }
    const abandoned = await h.send(staffPath, { action: 'start', sdp: 'v=0\r\n' }, priya.cookie)
    assert.equal(abandoned.status, 200)
    const consent = { action: 'join', location: 'away', state: 'OK', consent: true }
    if (relayBaa) {
      assert.ok((await h.send(abandoned.value.invite)).text.includes('data-ice="[]"'), 'the invitation carries no relay credential')
      await h.cmd('readiness.baa.revoke', { id: relayBaa.id })
      assert.equal((await h.send(abandoned.value.invite, consent)).status, 409)
      relayBaa = await recordRelayBaa()
    }
    const failedJoin = await h.send(abandoned.value.invite, consent)
    assert.equal(failedJoin.status, 200)
    assert.equal((await h.send(abandoned.value.invite)).status, 404, 'successful consent consumes the direct invite')
    assert.equal((await h.send(failedJoin.value.session, { action: 'leave', token: failedJoin.value.token })).status, 200)
    assert.equal((await h.send(failedJoin.value.session, { action: 'poll', token: failedJoin.value.token })).status, 404)

    function dropFirstResponse(page, pattern, action) {
      let dropped = false
      return page.route(pattern, async route => {
        if (!dropped && route.request().method() === 'POST' && route.request().postDataJSON().action === action) {
          dropped = true
          const response = await route.fetch({ maxRetries: 0 })
          assert.equal(response.status(), 200)
          await route.abort('connectionreset')
        } else await route.continue()
      })
    }
    await dropFirstResponse(clinician, '**/api/balm/video/*', 'connected')
    await dropFirstResponse(patientPage, '**/portal/video/session/*', 'answer')

    await clinician.goto(h.origin + schedule + '&appt=' + appointmentId)
    await clinician.getByRole('link', { name: 'Open video visit', exact: true }).click()
    await clinician.getByRole('button', { name: 'Start video visit', exact: true }).click()
    await clinician.locator('#video-invite').waitFor({ timeout: 20_000 }).catch(async () => {
      assert.fail('The clinician could not start the room. ' + await clinician.locator('#video-status').textContent())
    })
    const invite = new URL(await clinician.getByLabel('Private patient link').inputValue()).pathname

    assert.equal((await h.send('/portal/video/link/' + randomBytes(32).toString('base64url'))).status, 404)
    assert.equal((await h.send(invite, { action: 'join', location: 'home', state: 'TX', consent: true }, '', { origin: 'https://unrelated.example' })).status, 403)
    assert.equal((await h.send(invite, { action: 'join', location: 'home', state: 'TX' })).status, 400)
    assert.equal((await h.send('/portal/video/session/' + appointmentId, { action: 'poll' })).status, 404)
    assert.equal((await patientPage.goto(h.origin + reminderPath)).status(), 200)
    const join = patientPage.getByRole('button', { name: 'Consent and join video' })
    await patientPage.locator('[name=location]').selectOption('home')
    await patientPage.locator('[name=state]').selectOption('TX')
    await patientPage.getByRole('checkbox', { name: /agree to receive care by video/ }).check()
    await join.click()

    const playing = async page => {
      await page.getByRole('status').filter({ hasText: 'Video connected.' }).waitFor({ timeout: 25_000 })
      // Independently verify the receiving browser decoded and played the remote synthetic frames.
      await page.waitForFunction(() => {
        const remote = document.querySelector('#video-remote')
        return remote.videoWidth > 0 && remote.currentTime > 0 && remote.getVideoPlaybackQuality().totalVideoFrames > 0
      }, undefined, { timeout: 12_000 })
    }
    await Promise.all([playing(clinician), playing(patientPage)]).catch(async () => {
      const states = await Promise.all([clinician, patientPage].map(page => page.locator('#video-status').textContent()))
      const signaling = await h.db.prepare(`SELECT offer IS NOT NULL AS offered, answer IS NOT NULL AS answered,
        patient_seen_at IS NOT NULL AS admitted, offer LIKE '%a=candidate:%' AS offer_has_candidate,
        answer LIKE '%a=candidate:%' AS answer_has_candidate FROM bm_video_rooms WHERE appointment_id=?`).bind(appointmentId).first()
      assert.fail('Video did not play in both browsers. ' + JSON.stringify({ states, signaling }))
    })
    assert.equal((await h.send(invite)).status, 404, 'the account-free link is consumed')
    assert.equal((await h.db.prepare("SELECT COUNT(*) AS count FROM bm_audit WHERE action='video.connected' AND subject_id=?").bind(appointmentId).first()).count, 1)
    assert.equal((await h.send(portalPath, { action: 'join', location: 'away', state: 'OK', consent: true }, patientCookie)).status, 409, 'there is only one patient seat')
    // A dropped heartbeat must not disconnect an otherwise healthy call.
    let droppedHeartbeat = false
    await patientPage.route('**/portal/video/session/**', async route => {
      if (!droppedHeartbeat && route.request().postDataJSON().action === 'poll') {
        droppedHeartbeat = true
        await route.abort('internetdisconnected')
      } else await route.continue()
    })
    await patientPage.getByText('Checking the video connection…', { exact: true }).waitFor({ timeout: 12_000 })
    await playing(patientPage)
    assert.ok(droppedHeartbeat)

    await clinician.getByRole('button', { name: 'End video visit', exact: true }).click()
    await patientPage.getByText('The video room closed or the connection was lost.').waitFor({ timeout: 15_000 })

    const selected = await h.send(schedule + '&appt=' + appointmentId, undefined, priya.cookie)
    assert.match(selected.text, /Video consent recorded .*Patient at home in TX/)
    assert.match(selected.text, /Video started .*Ended /)
    assert.equal((await h.send(reminderPath)).status, 404, 'ending the visit revokes reminder access')
    const { claim, url } = await prepareVideoClaim(h, appointmentId, patient, priya)
    assert.deepEqual(claim.errors, [])
    assert.equal(claim.snapshot.placeOfService, '10')
    const exported = await h.send(url, undefined, h.owner)
    assert.equal(exported.status, 200)
    assert.match(exported.text, /CLM\*[^~]+\*\*\*10:B:1\*/)
    assert.match(exported.text, /SV1\*HC:97110:GP:95\*/)
  } finally {
    await Promise.allSettled([clinicianBrowser?.close(), patientBrowser?.close()])
    await h.close()
  }
})
