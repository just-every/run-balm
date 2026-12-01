import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { clinic } from './clinic.mjs'
import { portalLogin } from './portal-billing.mjs'

export async function continuityFixture(h, options = {}) {
  await h.finishSetup()
  const { service, practitioners: [priya] } = await clinic(h, ['ContinuityClinician'])
  await h.cmd('staff.save', { id: priya.id, name: 'Priya Shah', email: priya.email, role: 'practitioner', credentials: 'PT', active: true })
  const patient = await h.cmd('client.save', { firstName: 'Synthetic', lastName: 'Continuity', dateOfBirth: '1980-01-01', email: ['synthetic-balm-204','patient.example'].join('@') })
  const startsOn = '2099-03-01', endsOn = '2099-05-01'
  let roomId, time = '10:00', coverage = { startsOn, endsOn }, allowance = 5, bookedCount = 3
  if (options.crossDate) {
    await h.cmd('settings.save', { clinicName: 'Riverside Physio', timeZone: 'America/Chicago' })
    const hours = [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, start: '00:00', end: '24:00' }))
    const location = await h.cmd('location.save', { name: 'Evening clinic', timeZone: 'America/Los_Angeles', hours })
    const room = await h.cmd('room.save', { name: 'Evening treatment room' })
    await h.cmd('room.location', { roomId: room.id, locationId: location.id })
    roomId = room.id
    time = '23:00'
    coverage = { startsOn: '2099-03-09', endsOn: '2099-03-11' }
    allowance = 2
    bookedCount = 2
  }
  const initial = await h.cmd('appointment.book', { clientId: patient.id, practitionerId: priya.id, serviceId: service.id, date: '2099-02-28', time: '09:00' })
  const payer = await h.cmd('insurance.payer.save', { name: 'Synthetic continuity payer', payerId: 'SYNTH', unitMethod: 'cms', fees: [] })
  const policy = await h.cmd('insurance.policy.save', { clientId: patient.id, payerId: payer.id, memberId: 'synthetic-balm-201', relationship: '18', patientSex: 'F', address: '1 Synthetic St', city: 'Austin', state: 'TX', postalCode: '78701', ...coverage })
  const authInput = { policyId: policy.id, number: 'synthetic-balm-202', ...coverage, visits: allowance, bookingAction: 'warn' }
  const authorization = await h.cmd('insurance.authorization.save', authInput)
  const planInput = { clientId: patient.id, diagnoses: 'Synthetic knee rehabilitation', shortTermGoals: 'Comfortable stairs', longTermGoals: 'Return to activity', frequencyPerWeek: 2, durationWeeks: 6, interventions: 'Therapeutic exercise', startDate: startsOn, physicianName: 'Synthetic Physician', physicianEmail: ['synthetic-balm-203', 'physician.example'].join('@'), signature: 'Priya Shah', credentials: 'PT', attest: true }
  const plan = await h.cmd('plan.send', planInput, priya.cookie)
  const seriesInput = { clientId: patient.id, practitionerId: priya.id, serviceId: service.id, planId: plan.id, weekdays: [0, 2], time, ...(roomId ? { roomId } : {}) }
  const preview = await h.cmd('series.preview', seriesInput, priya.cookie)
  const booked = await h.cmd('series.book', { ...seriesInput, ...(options.crossDate ? { acknowledgeInsurance: 'on' } : {}), occurrences: preview.occurrences.map((o, i) => ({ date: o.date, time: o.time, skip: i >= bookedCount })) }, priya.cookie)
  await h.cmd('appointment.cancel', { id: booked.appointmentIds[0], reason: 'Synthetic cancellation one' }, priya.cookie)
  if (options.oneCancellation !== true) await h.cmd('appointment.cancel', { id: booked.appointmentIds[1], reason: 'Synthetic cancellation two' }, priya.cookie)
  return { priya, service, patient, initial, planInput, plan, seriesInput, preview, booked, authorization, authInput, policy }
}

export async function continuityJourney(h, proof = async () => {}) {
  const f = await continuityFixture(h, { oneCancellation: true })
  const { patient, priya, service, booked } = f
  const input = { seriesId: booked.seriesId }, read = () => h.cmd('continuity.read', { clientId: patient.id }, priya.cookie)
  await h.cmd('continuity.prepare', input, priya.cookie, 409)
  await h.cmd('appointment.cancel', { id: booked.appointmentIds[1], reason: 'Synthetic cancellation two' }, priya.cookie)
  await proof({ stage: 'prepare', f })
  const before = await h.state(), egress = h.outboundRequests.length
  const prepared = await h.cmd('continuity.prepare', input, priya.cookie)
  assert.equal(prepared.digest, createHash('sha256').update(JSON.stringify(prepared.payload)).digest('hex'))
  assert.deepEqual(prepared.payload.occurrences.map(o => o.date), ['2099-03-10', '2099-03-15'])
  assert.deepEqual(prepared.payload.authorization.map(a => [a.total, a.used, a.reserved, a.remaining, a.proposed, a.afterBooking]), [[5, 0, 1, 4, 2, 2]])
  assert.equal(prepared.payload.cancellations.length, 2)
  assert.equal((await h.cmd('continuity.prepare', input, priya.cookie)).id, prepared.id)
  assert.equal((await read()).proposals.length, 1)
  await proof({ stage: 'review', f, prepared })
  const approve = { id: prepared.id, digest: prepared.digest, confirm: true }
  await h.cmd('continuity.approve', { ...approve, digest: 'changed' }, priya.cookie, 409)
  const desk = await h.staff('ContinuityDesk', 'reception')
  const other = await h.staff('ContinuityOther', 'practitioner')
  const biller = await h.staff('ContinuityBiller', 'biller')
  for (const person of [desk, biller, other]) {
    for (const [name, fields] of [['continuity.prepare', input], ['continuity.approve', approve], ['continuity.read', { clientId: patient.id }]]) {
      const r = await h.send('/api/balm/command', { name, input: fields }, person.cookie)
      assert.ok([403, 404].includes(r.status), r.text)
      assert.ok(!r.text.includes(prepared.digest), 'no clinical review bytes in a refusal')
    }
    const page = await h.send('/api/balm/clients/' + patient.id, undefined, person.cookie)
    assert.ok(!page.text.includes(prepared.digest))
  }
  const key = await h.cmd('agent.create', { label: 'Synthetic scheduling key', scopes: ['appointments.read'] })
  const agent = await h.send('/api/balm/agent/command', { name: 'continuity.prepare', input }, '', { authorization: 'Bearer ' + key.token })
  assert.equal(agent.status, 403)
  assert.ok(!agent.text.includes(prepared.digest))
  // Current coverage changes invalidate the exact review, even when ordinary
  // booking would only warn about exhaustion.
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, visits: 1 })
  await h.cmd('continuity.approve', approve, priya.cookie, 409)
  await h.cmd('continuity.prepare', input, priya.cookie, 409)
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id })
  const refreshed = await h.cmd('continuity.prepare', input, priya.cookie)
  const refreshedApproval = { id: refreshed.id, digest: refreshed.digest, confirm: true }
  // A competing patient consumes capacity, so approval must not silently choose
  // new dates under the old review.
  const rival = await h.cmd('client.save', { firstName: 'Synthetic', lastName: 'Capacity' })
  const competing = await h.cmd('appointment.book', { clientId: rival.id, practitionerId: priya.id, serviceId: service.id, date: refreshed.payload.occurrences[0].date, time: '10:00' })
  await h.cmd('continuity.approve', refreshedApproval, priya.cookie, 409)
  await h.cmd('appointment.cancel', { id: competing.appointmentId, reason: 'Synthetic capacity released' })
  // Patient waitlist preferences are facts, never inferred consent. A new
  // preference refuses the reviewed sequence and the new preparation follows it.
  const wait = await h.cmd('waitlist.add', { clientId: patient.id, practitionerId: priya.id, serviceId: service.id, earliestDate: '2099-03-01', latestDate: '2099-04-20', weekdays: [2], timeFrom: '10:00', timeUntil: '10:45' })
  await h.cmd('continuity.approve', refreshedApproval, priya.cookie, 409)
  const waiting = await h.cmd('continuity.prepare', input, priya.cookie)
  assert.deepEqual(waiting.payload.occurrences.map(o => o.date), ['2099-03-10', '2099-03-17'])
  assert.equal(waiting.payload.waitlist[0].id, wait.id)
  const finalApprove = { id: waiting.id, digest: waiting.digest, confirm: true }
  const result = await h.cmd('continuity.approve', finalApprove, priya.cookie)
  assert.deepEqual([result.approved, result.booked, result.reserved, result.outbound], [true, false, false, false])
  await h.cmd('continuity.approve', finalApprove, priya.cookie, 409)
  await proof({ stage: 'approved', f, prepared: waiting })
  const history = (await read()).proposals.find(p => p.id === waiting.id)
  assert.equal(history.approved_by, priya.email)
  assert.deepEqual(history.payload, waiting.payload)
  const after = await h.state()
  assert.equal(after.appointments.filter(a => a.client_id === patient.id).length, before.appointments.filter(a => a.client_id === patient.id).length, 'approval adds no visit')
  assert.equal((await h.send('/api/balm/clients/' + patient.id, undefined, priya.cookie)).value.insurance.authorizations[0].reserved_allowance, 1)
  assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM bm_booking_payments').first()).n, 0)
  assert.equal((await h.db.prepare('SELECT COUNT(*) AS n FROM bm_offers').first()).n, 0)
  assert.ok(h.outboundRequests.slice(egress).every(r => r.pathname === '/emails'), 'no booking or text provider effect')
  assert.equal(h.mail.filter(m => !m.subject.includes('invited') && m.to.includes(['synthetic-balm-203','physician.example'].join('@'))).length, 1, 'only the earlier plan send reached the physician')
  await h.cmd('client.erase', { id: patient.id }, h.owner, 409)
  const unitInput = {...f.authInput,id:f.authorization.id,allowanceKind:'units',units:10,unitsPerVisit:3}
  await h.cmd('insurance.authorization.save',unitInput)
  const countBeforeRace=(await read()).proposals.length
  await h.cmd('continuity.prepare',input,priya.cookie,409,{'x-synthetic-session-revoke':priya.email})
  priya.cookie=await h.signIn(priya.email)
  assert.equal((await read()).proposals.length,countBeforeRace,'revocation in the preparation batch stores nothing')
  const units=await h.cmd('continuity.prepare',input,priya.cookie)
  assert.deepEqual(units.payload.authorization.map(a=>[a.total,a.used,a.reserved,a.remaining,a.proposed,a.afterBooking]),[[10,0,3,7,6,1]],'unit allowance counts the existing visit and both proposed reservations independently')
  const unitApproval={id:units.id,digest:units.digest,confirm:true}
  await h.cmd('continuity.approve',unitApproval,priya.cookie,409,{'x-synthetic-revoke':priya.email})
  priya.cookie=await h.signIn(priya.email)
  assert.equal((await read()).proposals.find(p=>p.id===units.id).approved_at,null,'revocation in approval batch records no approval')
  await h.cmd('continuity.approve',unitApproval,priya.cookie)
  const refusedRead=await h.send('/api/balm/command',{name:'continuity.read',input:{clientId:patient.id}},priya.cookie,{'x-synthetic-session-revoke':priya.email})
  assert.equal(refusedRead.status,409)
  assert.ok(!refusedRead.text.includes(units.digest),'revoked reads expose no proposal')
  priya.cookie=await h.signIn(priya.email)
  await h.cmd('hours.save',{practitionerId:other.id,hours:[0,1,2,3,4,5,6].map(weekday=>({weekday,start:'00:00',end:'24:00'}))})
  await h.cmd('appointment.book',{clientId:patient.id,practitionerId:other.id,serviceId:service.id,date:'2099-02-27',time:'09:00',acknowledgeInsurance:'on'})
  await h.cmd('plan.send',{...f.planInput,signature:'ContinuityOther',credentials:'PT'},other.cookie)
  await h.cmd('continuity.prepare',input,priya.cookie,409)
  const otherFile=await h.send('/api/balm/clients/'+patient.id,undefined,other.cookie)
  assert.equal(otherFile.status,200)
  assert.ok(!otherFile.text.includes(waiting.digest),'a second treating clinician still cannot see another clinician’s preparation')
  await h.cmd('plan.send', { ...f.planInput, frequencyPerWeek: 1 }, priya.cookie)
  await h.cmd('continuity.prepare', input, priya.cookie, 409)
  await h.cmd('continuity.approve', refreshedApproval, priya.cookie, 409)
  const expired = await h.cmd('plan.send', { ...f.planInput, startDate: '2000-01-01' }, priya.cookie)
  const expiredSeries = await h.cmd('series.preview', { ...f.seriesInput, planId: expired.id }, priya.cookie)
  assert.ok(expiredSeries.conflicts > 0)
  // Expiry is tested on a historically recorded series, with unchanged clinical
  // bytes; ordinary users cannot edit a signed plan to evade this refusal.
  const oldSeriesId = 'synthetic-balm-expired-series'
  await h.db.prepare('INSERT INTO bm_series SELECT ?,client_id,practitioner_id,service_id,room_id,?,skipped,created_at,created_by FROM bm_series WHERE id=?').bind(oldSeriesId, JSON.stringify({ firstDate: '2000-01-01', weekdays: [0, 2], weeks: 6, time: '10:00', planId: expired.id, planSha256: (await h.db.prepare('SELECT content_sha256 FROM bm_plans_of_care WHERE id=?').bind(expired.id).first()).content_sha256 }), booked.seriesId).run()
  const expiryRefusal = await h.cmd('continuity.prepare', { seriesId: oldSeriesId }, priya.cookie, 409)
  assert.equal(expiryRefusal.code, 'continuity_plan_expired')
  await h.send('/auth/signout', {}, priya.cookie)
  await h.cmd('continuity.prepare', input, priya.cookie, 401)
  await h.cmd('continuity.approve', refreshedApproval, priya.cookie, 401)
  return { ...f, prepared: waiting }
}

export async function continuityBookingJourney(h) {
  const f = await continuityFixture(h), { patient, priya, service } = f
  const input = { seriesId: f.booked.seriesId }
  const patientEmail = ['synthetic-balm-204', 'patient.example'].join('@')
  const cookie = await portalLogin(h, patientEmail)
  const count = async () => (await h.state()).appointments.filter(a => a.client_id === patient.id).length
  const allowance = async () => (await h.send('/api/balm/clients/' + patient.id, undefined, priya.cookie)).value.insurance.authorizations[0]
  const prepare = async () => {
    const p = await h.cmd('continuity.prepare', input, priya.cookie)
    await h.cmd('continuity.approve', { id: p.id, digest: p.digest, confirm: true }, priya.cookie)
    return p
  }
  const release = p => h.cmd('continuity.offer', { id: p.id, digest: p.digest, confirm: true }, priya.cookie)
  const accept = (id, expected = 303, headers = {}) => h.send('/portal/action', { name: 'continuity.accept', id, confirm: 'on' }, cookie, headers).then(r => { assert.equal(r.status, expected, r.text); return r })
  const baseline = await count()
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, allowanceKind: 'units', units: 10, unitsPerVisit: 3 })
  let prepared = await prepare()
  assert.ok(!(await h.send('/portal/home', undefined, cookie)).text.includes('data-continuity-offer='), 'preparation approval releases nothing to the patient')
  await accept(prepared.id, 404)
  const desk = await h.staff('ContinuityOfferDesk', 'reception'), biller = await h.staff('ContinuityOfferBiller', 'biller'), other = await h.staff('ContinuityOfferOther', 'practitioner')
  for (const person of [desk, biller, other]) {
    const refused = await h.send('/api/balm/command', { name: 'continuity.offer', input: { id: prepared.id, digest: prepared.digest, confirm: true } }, person.cookie)
    assert.ok([403, 404].includes(refused.status))
    assert.ok(!refused.text.includes(prepared.digest))
  }
  await h.cmd('continuity.offer', { id: prepared.id, digest: prepared.digest, confirm: true }, priya.cookie, 409, { 'x-synthetic-session-revoke': priya.email })
  assert.equal((await h.db.prepare('SELECT COUNT(*) n FROM bm_continuity_offers').first()).n, 0)
  priya.cookie = await h.signIn(priya.email)
  let offer = await release(prepared)
  assert.equal((await release(prepared)).id, offer.id, 'replayed release does not duplicate the offer')
  const outbound = h.outboundRequests.length
  const visible = await h.send('/portal/home', undefined, cookie)
  assert.ok(visible.text.includes(offer.id))
  assert.ok(!visible.text.includes(prepared.digest) && !visible.text.includes(f.authInput.number), 'patient sees dates, not the clinical source packet')
  assert.equal(await count(), baseline)
  assert.deepEqual([(await allowance()).reserved_allowance, (await allowance()).remaining_allowance], [3, 7], 'release reserves nothing')
  const foreign = await h.cmd('client.save', { firstName: 'Synthetic', lastName: 'Foreign continuity', email: ['synthetic-balm-205', 'patient.example'].join('@') })
  const foreignCookie = await portalLogin(h, ['synthetic-balm-205', 'patient.example'].join('@'))
  assert.ok(!(await h.send('/portal/home', undefined, foreignCookie)).text.includes(offer.id))
  assert.equal((await h.form('/portal/action', { name: 'continuity.accept', id: offer.id, confirm: 'on', clientId: patient.id }, foreignCookie)).status, 404)
  assert.equal((await h.form('/portal/action', { name: 'continuity.accept', id: offer.id }, cookie)).status, 400)
  await accept(offer.id, 403, { origin: 'https://foreign.example' })
  const competing = await h.cmd('appointment.book', { clientId: foreign.id, practitionerId: priya.id, serviceId: service.id, date: prepared.payload.occurrences[1].date, time: '10:00' })
  await accept(offer.id, 409)
  assert.equal(await count(), baseline, 'one unavailable date refuses every replacement')
  await h.cmd('appointment.cancel', { id: competing.appointmentId, reason: 'Synthetic capacity restored' })
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, allowanceKind: 'units', units: 6, unitsPerVisit: 3 })
  await accept(offer.id, 409)
  assert.equal(await count(), baseline, 'insufficient authorization books no date')
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, allowanceKind: 'units', units: 10, unitsPerVisit: 3 })
  await accept(offer.id, 409)
  assert.equal(await count(), baseline, 'changed authorization requires a new exact review even after its allowance is restored')
  prepared = await prepare(); offer = await release(prepared)
  await h.cmd('continuity.withdraw', { id: offer.id }, priya.cookie)
  await accept(offer.id, 409)
  offer = await release(prepared)
  await h.send('/auth/signout', {}, priya.cookie)
  await accept(offer.id, 409)
  priya.cookie = await h.signIn(priya.email)
  offer = await release(prepared)
  await accept(offer.id, 409, { 'x-synthetic-revoke': priya.email })
  assert.equal(await count(), baseline, 'live clinician revocation in the booking transaction creates no visit')
  priya.cookie = await h.signIn(priya.email)
  offer = await release(prepared)
  await accept(offer.id, 409, { 'x-synthetic-patient-revoke': patient.id })
  assert.equal(await count(), baseline, 'live patient-session revocation creates no visit')
  const freshCookie = await portalLogin(h, patientEmail)
  const outcomes = await Promise.all([1, 2].map(() => h.form('/portal/action', { name: 'continuity.accept', id: offer.id, confirm: 'on' }, freshCookie)))
  assert.deepEqual(outcomes.map(r => r.status).sort(), [303, 409], outcomes.map(r => r.text).join('\n'))
  const receipt = await h.db.prepare('SELECT * FROM bm_continuity_acceptances WHERE offer_id=?').bind(offer.id).first()
  const ids = JSON.parse(receipt.appointment_ids)
  assert.equal(ids.length, 2)
  assert.equal(await count(), baseline + 2)
  assert.deepEqual((await h.state()).appointments.filter(a => ids.includes(a.id)).map(a => a.start_at).sort(), prepared.payload.occurrences.map(o => o.startAt).sort())
  assert.deepEqual([(await allowance()).used_allowance, (await allowance()).reserved_allowance, (await allowance()).remaining_allowance], [0, 9, 1], 'existing visit plus two atomic reservations consume nine of ten units')
  assert.deepEqual(JSON.parse(receipt.authorization).map(a => [a.remaining, a.proposed, a.afterBooking]), [[7, 6, 1]])
  assert.ok((await h.send('/portal/home', undefined, freshCookie)).text.includes('All replacement visits are booked above'))
  assert.equal((await h.form('/portal/action', { name: 'continuity.accept', id: offer.id, confirm: 'on' }, freshCookie)).status, 409)
  await h.cmd('continuity.prepare', input, priya.cookie, 409)
  assert.equal(await count(), baseline + 2, 'replaced cancellations cannot fund another replacement sequence')
  assert.ok(h.outboundRequests.slice(outbound).every(r => r.pathname === '/emails'), 'no text or automatic delivery is claimed')
  const audit = (await h.db.prepare("SELECT action FROM bm_audit WHERE client_id=? AND action LIKE 'continuity.%'").bind(patient.id).all()).results
  for (const action of ['continuity.offered_in_portal', 'continuity.offer_withdrawn', 'continuity.accepted_and_booked']) assert.ok(audit.some(r => r.action === action), action)
}

export async function continuityEpisodeJourney(h) {
  const f = await continuityFixture(h), { patient, priya } = f
  await h.cmd('episode.open', { clientId: patient.id, title: 'Later episode', directAccess: true })
  const prepared = await h.cmd('continuity.prepare', { seriesId: f.booked.seriesId }, priya.cookie)
  assert.equal(prepared.payload.episodeId, '', 'the historical plan remains unassigned')
  assert.deepEqual(prepared.payload.authorization.map(a => [a.remaining, a.proposed, a.afterBooking]), [[4, 2, 2]])
  await h.cmd('continuity.approve', { id: prepared.id, digest: prepared.digest, confirm: true }, priya.cookie)
  const offer = await h.cmd('continuity.offer', { id: prepared.id, digest: prepared.digest, confirm: true }, priya.cookie)
  const cookie = await portalLogin(h, ['synthetic-balm-204', 'patient.example'].join('@'))
  assert.equal((await h.form('/portal/action', { name: 'continuity.accept', id: offer.id, confirm: 'on' }, cookie)).status, 303)
  const file = (await h.send('/api/balm/clients/' + patient.id, undefined, priya.cookie)).value
  assert.deepEqual(file.insurance.authorizations.map(a => [a.reserved_allowance, a.remaining_allowance]), [[3, 2]], 'replacement bookings consume the reviewed authorization even after an episode is opened')
  const receipt = await h.db.prepare('SELECT appointment_ids FROM bm_continuity_acceptances WHERE offer_id=?').bind(offer.id).first()
  const ids = JSON.parse(receipt.appointment_ids)
  assert.equal(ids.length, 2)
  assert.deepEqual((await h.state()).appointments.filter(a => ids.includes(a.id)).map(a => a.start_at).sort(), prepared.payload.occurrences.map(o => o.startAt).sort())
  console.log('PROBE AGENT-002 episode accounting: series, later episode, portal acceptance -> two bookings, three reservations, two visits remaining')
}

export async function continuityAuthorizationJourney(h) {
  const { patient, priya, booked, authorization, authInput, seriesInput } = await continuityFixture(h, { crossDate: true })
  const earlier = await h.cmd('insurance.authorization.save', { ...authInput, number: 'synthetic-balm-earlier', startsOn: '2099-03-07', visits: 4 })
  const input = { seriesId: booked.seriesId }
  const prepared = await h.cmd('continuity.prepare', input, priya.cookie)
  const reviewed = prepared.payload.occurrences
  // 11 pm Pacific is 1 am Central the next day. Both visits use the same
  // authorization, which starts after the first appointment's Pacific date.
  assert.equal(prepared.payload.timeZone, 'America/Los_Angeles')
  assert.deepEqual(reviewed.map(o => [o.date, o.startAt, o.endAt, o.authorizationId, o.allowance]), [
    ['2099-03-08', '2099-03-09T06:00:00.000Z', '2099-03-09T06:45:00.000Z', authorization.id, 1],
    ['2099-03-10', '2099-03-11T06:00:00.000Z', '2099-03-11T06:45:00.000Z', authorization.id, 1],
  ])
  assert.deepEqual(prepared.payload.authorization.map(a => [a.id, a.total, a.remaining, a.proposed, a.afterBooking]), [[authorization.id, 2, 2, 2, 0]])
  const reviewPage = await h.send('/app/clients/' + patient.id, undefined, priya.cookie)
  assert.equal(reviewPage.status, 200)
  const reviewedTimes = /Mar 8, 2099, 11:00 PM.*Mar 10, 2099, 11:00 PM/
  assert.match(reviewPage.text, reviewedTimes)
  assert.match(reviewPage.text, /This sequence would use 2 and leave 0/)
  const review = { id: prepared.id, digest: prepared.digest, confirm: true }
  await h.cmd('continuity.approve', review, priya.cookie)
  const offer = await h.cmd('continuity.offer', review, priya.cookie)
  const cookie = await portalLogin(h, ['synthetic-balm-204', 'patient.example'].join('@'))
  const portal = () => h.send('/portal/home', undefined, cookie)
  const offered = await portal()
  assert.match(offered.text, /Times in America\/Los_Angeles/)
  assert.match(offered.text, reviewedTimes)
  const account = async () => {
    const { value } = await h.send('/api/balm/clients/' + patient.id, undefined, priya.cookie)
    return Object.fromEntries(value.insurance.authorizations.map(a => [a.id, [a.used_allowance, a.reserved_allowance, a.remaining_visits]]))
  }
  assert.deepEqual(await account(), { [authorization.id]: [0, 0, 2], [earlier.id]: [0, 0, 4] }, 'releasing the offer reserves nothing')
  const accept = () => h.form('/portal/action', { name: 'continuity.accept', id: offer.id, confirm: 'on' }, cookie)
  const accepted = await accept()
  assert.equal(accepted.status, 303, accepted.text)
  const replacements = async () => (await h.state()).appointments
    .filter(a => a.series_id === booked.seriesId && a.status === 'booked')
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
    .map(a => [a.start_at, a.end_at, a.room_id])
  const expected = reviewed.map(o => [o.startAt, o.endAt, seriesInput.roomId])
  assert.deepEqual(await replacements(), expected)
  const expectedAccount = { [authorization.id]: [0, 2, 0], [earlier.id]: [0, 0, 4] }
  assert.deepEqual(await account(), expectedAccount)
  const confirmed = await portal()
  assert.deepEqual([...confirmed.text.matchAll(/Upcoming visit<\/p><h3>([^<]+)<\/h3>/g)].map(m => m[1]),
    ['Sat, Feb 28, 2099, 9:00 AM CST', 'Sun, Mar 8, 2099, 11:00 PM PDT', 'Tue, Mar 10, 2099, 11:00 PM PDT'])
  assert.match(confirmed.text, /Time in America\/Los_Angeles/)
  assert.match(confirmed.text, /All replacement visits are booked above/)
  assert.equal((await accept()).status, 409)
  await h.cmd('continuity.prepare', input, priya.cookie, 409)
  assert.deepEqual(await replacements(), expected, 'replay creates no new visits')
  assert.deepEqual(await account(), expectedAccount, 'replay creates no further reservations')
}

export async function continuityDisciplineJourney(h) {
  const f = await continuityFixture(h), { patient, priya, service } = f
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, practitionerId: priya.id })
  const ot = await h.staff('ContinuityOT', 'practitioner', { discipline: 'ot' })
  await h.cmd('hours.save', { practitionerId: ot.id, hours: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, start: '00:00', end: '24:00' })) })
  const otService = await h.cmd('service.save', { name: 'Occupational therapy', durationMinutes: 45, priceCents: 9500 })
  const otInput = { clientId: patient.id, practitionerId: ot.id, serviceId: otService.id, firstDate: '2099-03-01', weeks: 6, weekdays: [0, 2], time: '09:00' }
  const otPreview = await h.cmd('series.preview', otInput)
  await h.cmd('series.book', { ...otInput, occurrences: otPreview.occurrences })
  const prepared = await h.cmd('continuity.prepare', { seriesId: f.booked.seriesId }, priya.cookie)
  assert.deepEqual(prepared.payload.occurrences.map(o => o.date), ['2099-03-10', '2099-03-15'], 'unrelated OT visits do not consume the PT plan frequency')
  assert.deepEqual(prepared.payload.authorization.map(a => [a.remaining, a.proposed, a.afterBooking]), [[4, 2, 2]])
  await h.cmd('continuity.approve', { id: prepared.id, digest: prepared.digest, confirm: true }, priya.cookie)
  // Another PT service still consumes this plan's weekly frequency, while any
  // overlapping patient visit still prevents a replacement at that time.
  const ptService = await h.cmd('service.save', { name: 'Physical therapy follow-up', durationMinutes: 45, priceCents: 9500 })
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, practitionerId: priya.id, visits: 100 })
  const ptInput = { ...otInput, practitionerId: priya.id, serviceId: ptService.id, time: '11:00' }
  const ptPreview = await h.cmd('series.preview', ptInput, priya.cookie)
  const ptBooked = await h.cmd('series.book', { ...ptInput, occurrences: ptPreview.occurrences }, priya.cookie)
  await h.cmd('continuity.prepare', { seriesId: f.booked.seriesId }, priya.cookie, 409)
  for (const visitId of ptBooked.appointmentIds) await h.cmd('appointment.cancel', { id: visitId, reason: 'Synthetic PT schedule released' }, priya.cookie)
  await h.cmd('insurance.authorization.save', { ...f.authInput, id: f.authorization.id, practitionerId: priya.id })
  const overlap = await h.cmd('appointment.book', { clientId: patient.id, practitionerId: ot.id, serviceId: otService.id, date: '2099-03-10', time: '10:00' }, ot.cookie)
  const blocked = await h.cmd('continuity.prepare', { seriesId: f.booked.seriesId }, priya.cookie)
  assert.deepEqual(blocked.payload.occurrences.map(o => o.date), ['2099-03-15', '2099-03-17'], 'OT overlap still excludes the occupied time')
  await h.cmd('appointment.cancel', { id: overlap.appointmentId, reason: 'Synthetic OT overlap released' }, ot.cookie)
  const restored = await h.cmd('continuity.prepare', { seriesId: f.booked.seriesId }, priya.cookie)
  assert.deepEqual(restored.payload.occurrences.map(o => o.date), ['2099-03-10', '2099-03-15'])
  assert.equal((await h.send('/api/balm/clients/' + patient.id, undefined, priya.cookie)).value.insurance.authorizations[0].remaining_allowance, 4)
  console.log('PROBE AGENT-002 discipline cadence: concurrent OT and PT series -> PT replacements remain feasible; PT frequency and patient overlap still refuse occupied dates')
}
