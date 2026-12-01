import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from './harness.mjs'
import { clinic, pastVisit } from './clinic.mjs'
import { fakeProviders } from './fakes/stripe.mjs'
import { installmentTick, recordedAuthorization } from './payment-plan-fixtures.mjs'

const year = new Date().getUTCFullYear(), coverage = { startsOn: `${year - 1}-01-01`, endsOn: `${year + 1}-12-31` }

/** A referral whose authorization runs low, with a signed treatment note in the case. */
async function lowAuthorizationCase(h) {
  await h.finishSetup()
  const { service, practitioners: [priya] } = await clinic(h)
  await h.cmd('staff.save', { id: priya.id, name: 'Priya Shah', email: priya.email, role: 'practitioner', credentials: 'PT', active: true })
  await h.cmd('insurance.settings.save', { billingNpi: '1234567893', taxId: '123456789', address: '100 Main St', city: 'Austin', state: 'TX', postalCode: '78701', senderId: 'BALMTEST', contactName: 'Jordan Clinic', contactPhone: '5125550100' })
  const payer = await h.cmd('insurance.payer.save', { name: 'Aetna', payerId: '60054', receiverId: 'AETNA', unitMethod: 'cms', fees: [{ code: '97110', cents: 3500 }] })
  const patient = await h.cmd('client.save', { firstName: 'Marcus', lastName: 'Thompson', dateOfBirth: '1990-02-11', email: 'marcus@client.example' })
  const policy = await h.cmd('insurance.policy.save', { clientId: patient.id, payerId: payer.id, memberId: 'MEMBER123', relationship: '18', patientSex: 'M', address: '200 Oak St', city: 'Austin', state: 'TX', postalCode: '78701', ...coverage })
  const visitId = await pastVisit(h, patient.id, priya, service.id)
  await h.cmd('appointment.attend', { id: visitId })
  const note = await h.cmd('note.write', { clientId: patient.id, appointmentId: visitId, body: 'Synthetic progress: knee flexion 120 degrees, stairs reciprocal. Goal: return to running.', charges: [{ code: '97110', minutes: 38 }] }, priya.cookie)
  await h.cmd('note.sign', { id: note.id, revision: 1, signature: 'Priya Shah', attest: true }, priya.cookie)
  const auth = await h.cmd('insurance.authorization.save', { policyId: policy.id, number: 'AUTH3', ...coverage, visits: 3 })
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  await h.cmd('appointment.book', { clientId: patient.id, practitionerId: priya.id, serviceId: service.id, date: tomorrow, time: '12:00', acknowledgeInsurance: 'on' })
  const referral = { clientId: patient.id, policyId: policy.id, receivedOn: coverage.startsOn, referringFirst: 'Anil', referringLast: 'Patel', referringNpi: '1234567893', diagnosis: 'M23.611 right knee ACL', authorizationEmail: 'auth-desk@payer.example' }
  return { priya, patient, visitId, note, auth, referral, opened: await h.cmd('case.open', referral) }
}

test('a referral whose authorization runs low gets a cited request lined up, sent only once a person approves, and kept with who approved it', async () => {
  await run(async h => {
    const { priya, patient, visitId, note, auth, opened } = await lowAuthorizationCase(h)

    // The agent keeps the case's state and lines up the request, citing the records it used. Nothing is sent yet.
    const listed = (await h.send('/api/balm/cases', undefined, h.owner)).value
    const c = listed.cases.find(x => x.referral.id === opened.id)
    assert.equal(c.stages.find(s => s.id === 'authorization').state, 'waiting')
    assert.equal(c.stages.find(s => s.id === 'notes').state, 'done')
    const step = c.steps.find(s => s.kind === 'authorization.request')
    assert.match(step.why, /Only 1 authorized visit of 3 is left \(1 used, 1 booked\)/)
    assert.ok(step.citations.some(x => x.href === `/app/clients/${patient.id}#authorization-${auth.id}`))
    assert.ok(step.citations.some(x => x.href === `/app/clients/${patient.id}#note-${note.id}` && /signed .* by Priya Shah, PT/.test(x.label)))
    assert.ok(step.citations.some(x => x.href === `/app/clients/${patient.id}#visit-${visitId}`))
    assert.equal(step.sends.to, 'auth-desk@payer.example')
    assert.equal(listed.wording.ready, false); assert.match(listed.wording.line, /needs an AI key/)
    assert.equal(h.mail.filter(m => m.to.includes('auth-desk@payer.example')).length, 0)

    // Only a person at the desk approves, and only the step as it was reviewed.
    await h.cmd('case.approve', { caseId: opened.id, key: step.key, digest: step.digest, wording: 'x' }, priya.cookie, 403)
    await h.cmd('case.approve', { caseId: opened.id, key: step.key, digest: 'stale', wording: 'x' }, h.owner, 409)
    const page = await h.send('/app/cases', undefined, h.owner)
    assert.equal(page.status, 200); assert.match(page.text, /Send to payer/); assert.match(page.text, /Records used/)

    const wording = 'We request 3 further visits to continue care toward return to running.'
    const approved = await h.form('/app/action?name=case.approve&returnTo=/app/cases', { caseId: opened.id, key: step.key, digest: step.digest, wording, reviewed: 'on' }, h.owner)
    assert.equal(approved.status, 303, approved.text)
    const sent = h.mail.filter(m => m.to.includes('auth-desk@payer.example'))
    assert.equal(sent.length, 1)
    assert.equal(sent[0].subject, 'Authorization request: Aetna member MEMBER123')
    assert.match(sent[0].text, /Current authorization: AUTH3, 3 visits/); assert.match(sent[0].text, new RegExp(wording)); assert.match(sent[0].text, /Attached: Treatment note, signed/)
    assert.equal(sent[0].attachments.length, 1); assert.match(sent[0].attachments[0].filename, /\.pdf$/)

    const after = (await h.send('/api/balm/cases', undefined, h.owner)).value.cases.find(x => x.referral.id === opened.id)
    assert.ok(!after.steps.some(s => s.key === step.key))
    assert.equal(after.history[0].approved_by, 'owner@clinic.example'); assert.equal(after.history[0].status, 'done'); assert.equal(after.history[0].result.delivery, 'sent'); assert.equal(after.history[0].wording, wording)
    await h.cmd('case.approve', { caseId: opened.id, key: step.key, digest: step.digest, wording }, h.owner, 409)
    assert.equal(h.mail.filter(m => m.to.includes('auth-desk@payer.example')).length, 1)
  })
})

test('a request that attaches a signed note goes out only on the owner’s approval', async () => {
  await run(async h => {
    const { referral, opened } = await lowAuthorizationCase(h)
    const desk = await h.staff('Rhea', 'reception')
    // The desk keeps a case's details current, including where the payer takes requests.
    await h.cmd('case.open', { ...referral, id: opened.id, authorizationEmail: 'requests@elsewhere.example' }, desk.cookie)
    const step = (await h.send('/api/balm/cases', undefined, desk.cookie)).value.cases.find(x => x.referral.id === opened.id).steps.find(s => s.kind === 'authorization.request')
    assert.equal(step.sends.to, 'requests@elsewhere.example')
    assert.ok(step.sends.attachment, 'the request attaches the signed note')
    await h.cmd('case.approve', { caseId: opened.id, key: step.key, digest: step.digest, wording: step.wording }, desk.cookie, 403)
    await h.cmd('case.draft', { caseId: opened.id, key: step.key }, desk.cookie, 403)
    assert.equal(h.mail.filter(m => m.to.includes('requests@elsewhere.example')).length, 0, 'nothing leaves on the desk’s approval')
    await h.cmd('case.approve', { caseId: opened.id, key: step.key, digest: step.digest, wording: step.wording }, h.owner)
    assert.equal(h.mail.filter(m => m.to.includes('requests@elsewhere.example')).length, 1, 'the owner approves the exact step they reviewed')
  })
})

test('AGENT-001: a case cites the posted balance and opens a payment plan draft without charging or messaging', async () => {
  const stripe = fakeProviders()
  await run(async h => {
    await h.finishSetup()
    const { practitioners: [priya] } = await clinic(h)
    const desk = await h.staff('Rhea', 'reception')
    const service = await h.cmd('service.save', { name: 'Follow-up', durationMinutes: 30, priceCents: 8640 })
    const extraService = await h.cmd('service.save', { name: 'Short follow-up', durationMinutes: 30, priceCents: 1000 })
    const patient = await h.cmd('client.save', { firstName: 'Ava', lastName: 'Ng', email: 'ava@client.example' }, desk.cookie)
    const other = await h.cmd('client.save', { firstName: 'Maya', lastName: 'Lee' }, desk.cookie)
    const opened = await h.cmd('case.open', { clientId: patient.id, receivedOn: coverage.startsOn, referringFirst: 'Anil', referringLast: 'Patel' }, desk.cookie)
    const approveInvoice = async (serviceId, hours) => {
      const visit = await pastVisit(h, patient.id, priya, serviceId, desk.cookie, hours)
      await h.cmd('appointment.attend', { id: visit }, priya.cookie)
      const invoice = await h.cmd('invoice.prepare', { appointmentId: visit }, desk.cookie)
      await h.cmd('invoice.approve', { id: invoice.id }, desk.cookie)
      return invoice
    }
    const invoice = await approveInvoice(service.id, 2)

    await h.cmd('pay.stripe.connect', { secretKey: 'synthetic-balm-1' })
    const link = await h.cmd('pay.link.create', { clientId: patient.id, purpose: 'card', delivery: 'shown' }, desk.cookie)
    const cardPath = new URL(link.url).pathname
    const checkout = await h.form(cardPath + '?do=card', { consent: 'on' })
    assert.equal(checkout.status, 303)
    const session = checkout.location.split('/').pop()
    stripe.complete(session)
    assert.match((await h.send(cardPath + '?setup=' + session)).text, /Your card is saved/)

    const outboundBefore = h.outboundRequests.length
    const mailBefore = h.mail.length
    const getCase = async () => (await h.send('/api/balm/cases', undefined, desk.cookie)).value.cases.find(c => c.referral.id === opened.id)
    const draft = (await getCase()).paymentPlanDraft
    const path = `/app/clients/${patient.id}`
    assert.equal(draft.balanceCents, 8640)
    assert.deepEqual(draft.installments, [4320, 4320])
    assert.equal(draft.citation.href, path + '#billing')
    const cases = await h.send('/app/cases', undefined, desk.cookie)
    assert.match(cases.text, /Proposed monthly installments of \$43\.20 and \$43\.20/)
    assert.ok(cases.text.includes(`href="${draft.citation.href}">posted patient balance of $86.40</a>`))
    assert.ok(cases.text.includes(`href="${draft.href.replace('&', '&amp;')}">Open payment plan draft</a>`))

    const page = await h.send(draft.href.split('#')[0], undefined, desk.cookie)
    assert.equal(page.status, 200)
    assert.match(page.text, /<details open><summary>Create monthly payment plan/)
    assert.match(page.text, /name="amount" type="text" value="43\.20"[^>]*readonly/)
    assert.match(page.text, /name="months" type="number" value="2"[^>]*readonly/)
    assert.match(page.text, /name="firstDue" type="date" value=""[^>]*required/)
    assert.match(page.text, /name="evidence" type="text" value=""[^>]*required/)
    assert.match(page.text, /name="authorized" required/)
    const file = async () => (await h.send(`/api/balm/clients/${patient.id}`, undefined, desk.cookie)).value.billing
    const before = await file()
    assert.deepEqual(before.plans, [])
    assert.deepEqual(before.payments, [])
    assert.equal(before.links.length, 1, 'only the saved-card setup link exists')
    assert.equal(h.outboundRequests.length, outboundBefore, 'opening the draft makes no provider calls or sends')
    assert.equal(h.mail.length, mailBefore, 'opening the draft sends no mail')

    const unrelated = await h.send(draft.href.replace(path, `/app/clients/${other.id}`).split('#')[0], undefined, desk.cookie)
    assert.match(unrelated.text, /payment plan draft is no longer current/)
    await h.send('/api/balm/cases', undefined, priya.cookie).then(result => assert.equal(result.status, 403))

    const action = `/app/action?name=pay.plan.create&returnTo=${path}`
    const fields = {
      clientId: patient.id, casePlan: draft.caseId, planDraft: draft.digest, amount: '43.20', months: '2',
      firstDue: '2030-01-31', ...recordedAuthorization(), authorized: 'on',
    }
    assert.equal((await h.form(action, { ...fields, authorized: '' }, desk.cookie)).status, 400)
    assert.equal((await h.form(action, { ...fields, amount: '45.00' }, desk.cookie)).status, 409)
    assert.equal((await h.form(action, { ...fields, months: '3' }, desk.cookie)).status, 409)
    await h.cmd('payment.record', { invoiceId: invoice.id, amountCents: 1000, reference: 'CASE-PLAN-1000' }, desk.cookie)
    const stalePage = await h.send(draft.href.split('#')[0], undefined, desk.cookie)
    assert.match(stalePage.text, /payment plan draft is no longer current/)
    assert.doesNotMatch(stalePage.text, /name="amount" type="text" value="43\.20"/)
    const staleSubmit = await h.form(action, fields, desk.cookie)
    assert.equal(staleSubmit.status, 409)
    assert.match(staleSubmit.text, /payment plan draft is no longer current/)
    assert.deepEqual((await file()).plans, [])

    await approveInvoice(extraService.id, 5)
    assert.equal((await file()).ledger.patientBalanceCents, 8640)
    assert.match((await h.send(draft.href.split('#')[0], undefined, desk.cookie)).text, /payment plan draft is no longer current/)
    assert.equal((await h.form(action, fields, desk.cookie)).status, 409)

    await h.cmd('payment.record', { invoiceId: invoice.id, amountCents: 1001, reference: 'CASE-PLAN-1001' }, desk.cookie)
    const fresh = (await getCase()).paymentPlanDraft
    assert.deepEqual(fresh.installments, [3820, 3819])
    assert.equal((await h.form(action, { ...fields, planDraft: fresh.digest, amount: '38.20' }, desk.cookie)).status, 303)
    const after = await file()
    assert.equal(after.plans[0].amount_cents, 3820)
    assert.equal(after.plans[0].authorization_evidence, fields.evidence)
    assert.match(after.plans[0].authorization_text, /up to \$38\.20 and \$38\.19/)
    assert.deepEqual(after.plans[0].installments.map(i => i.amount_cents), [3820, 3819])
    assert.deepEqual(after.plans[0].installments.map(i => i.status), ['scheduled', 'scheduled'])
    assert.deepEqual(after.payments, [])
    assert.equal(h.outboundRequests.length, outboundBefore)
    assert.equal((await getCase()).paymentPlanDraft, null)

    await installmentTick(h, '2030-01-31')
    await approveInvoice(extraService.id, 8)
    await installmentTick(h, '2030-02-28')
    assert.deepEqual(stripe.calls.filter(c => c.path === '/payment_intents').map(c => c.body.amount), ['3820', '3819'])
    assert.equal((await file()).ledger.patientBalanceCents, 1000)
  }, { origin: 'https://synthetic-balm.example', outbound: stripe.handler })
})

test('month reconciliation cites missing ERA and duplicate settlement originals and only approves preparations', {timeout:120000}, async()=>{const {financeReviewJourney}=await import('./finance-review-journey.mjs');await run(financeReviewJourney)})

test('AGENT-006: episode questionnaires follow up once within shared limits and a cited score and adherence brief becomes a clinician-edited progress report', {timeout:120000}, async()=>{const {outcomeFollowthroughJourney}=await import('./outcome-followthrough-journey.mjs');await run(outcomeFollowthroughJourney)})

test('denial appeal preserves cited adjudications, fences current evidence and billing authority, and resolves only on posted payment', {timeout:120000},async()=>{const {denialJourney}=await import('./denial-resolver-journey.mjs');await run(denialJourney)})

test('care continuity prepares cited feasible dates and only the current treating clinician approves the exact preparation', {timeout:120000}, async()=>{const {continuityJourney,continuityBookingJourney,continuityEpisodeJourney,continuityDisciplineJourney}=await import('./continuity-journey.mjs');await run(continuityJourney,{entry:'tests/communication-worker.ts'});await run(continuityBookingJourney,{entry:'tests/communication-worker.ts'});await run(continuityEpisodeJourney,{entry:'tests/communication-worker.ts'});await run(continuityDisciplineJourney,{entry:'tests/communication-worker.ts'})})
test('inbox prepares cited administrative requests, preserves clinical privacy and sends one exact approved portal reply', {timeout:120000}, async()=>{const {inboxJourney}=await import('./inbox-journey.mjs');await run(inboxJourney,{entry:'tests/communication-worker.ts'})})

test('INS-004: a case renews from a fixed progress packet and records one payer-approved visit allowance', {timeout:120000}, async()=>{
  const {reauthorizationJourney}=await import('./authorization-request-journey.mjs')
  await run(reauthorizationJourney)
})
