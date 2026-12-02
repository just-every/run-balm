import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { portalLogin } from './portal-billing.mjs'

const filesByName = {
  patients: 'Patients-Cliniko-20261202.csv',
  attendees: 'Attendees-Cliniko-20261202.csv',
  calendar: 'CalendarEvents-Cliniko-20261202.csv',
  notes: 'TreatmentNotes-Cliniko-20261202.csv',
  invoices: 'Invoices-Cliniko-20261202.csv',
  balances: 'Independent-aging-control.csv',
}
const fixture = new URL('./fixtures/movein/cliniko-native/', import.meta.url)
const patients = [
  ['Zoë', 'D’Ávila', '1951-02-03', 'Ana Ibarra', 'Physical therapy follow-up', '2025-11-02T06:15:00.000Z', '2025-11-02T07:00:00.000Z'],
  ['李', '小岚', '1951-03-04', 'Linh Tran', 'Occupational therapy evaluation', '2025-11-02T07:15:00.000Z', '2025-11-02T08:00:00.000Z'],
  ['Núria', 'Font-Solé', '1951-04-02', 'Samir Rao', 'Speech therapy follow-up', '2025-03-09T08:15:00.000Z', '2025-03-09T09:00:00.000Z'],
  ['Amélie', 'Leclerc', '1951-05-01', 'Ana Ibarra', 'Physical therapy follow-up', '2031-01-10T16:00:00.000Z', '2031-01-10T16:45:00.000Z'],
  ['Håkon', 'Åberg', '1951-05-30', 'Linh Tran', 'Occupational therapy evaluation', '2025-04-08T16:00:00.000Z', '2025-04-08T16:45:00.000Z'],
]

export async function clinikoNativeJourney(h) {
  await h.finishSetup()
  await h.cmd('settings.save', { clinicName: 'North Loop Rehabilitation', timeZone: 'America/Chicago', taxId: '12-3456789', address: '41 Example Ave, Austin, TX' })
  const staff = new Map(), services = new Map()
  for (const [index, patient] of patients.slice(0, 3).entries()) {
    const [, , , practitioner, service] = patient
    const practice = await h.cmd('staff.save', { name: practitioner, email: `practitioner-${index}@example.com`, role: 'practitioner', discipline: ['pt', 'ot', 'slp'][index] })
    staff.set(practitioner, practice.id)
    const type = await h.cmd('service.save', { name: service, durationMinutes: 45, priceCents: 15000 })
    services.set(service, type.id)
  }
  for (const name of ['North Loop Therapy', 'Cedar Therapy']) await h.cmd('room.save', { name })
  const key = await h.cmd('agent.create', { label: 'Cliniko move rehearsal', scopes: ['migration.prepare'] })
  const files = await Promise.all(Object.entries(filesByName).map(async ([kind, name]) => ({ kind, name, csv: await readFile(new URL(name, fixture), 'utf8') })))
  const input = { provider: 'cliniko', files, dateFormat: 'YMD' }
  const agentInput = { ...input, files: files.filter(file => file.kind !== 'notes') }
  const agentPrepare = async args => h.send('/api/balm/agent/command', { name: 'movein.prepare', input: args }, '', { authorization: 'Bearer ' + key.token })
  assert.equal((await agentPrepare(input)).status, 403)
  const mailBefore = h.mail.length, requestsBefore = h.outboundRequests.length
  const started = performance.now()
  const proposal = await agentPrepare(agentInput)
  const agentPrepareMs = Math.round(performance.now() - started)
  assert.equal(proposal.status, 200, proposal.text)
  assert.equal(proposal.value.result.ownerReviewRequired, true)
  assert.doesNotMatch(proposal.text, /client-1@example\.com|D’Ávila|1938071352550420001|records\.example\.com/)

  const bad = structuredClone(input)
  const badPatients = bad.files.find(f => f.kind === 'patients')
  badPatients.csv += badPatients.csv.split('\n')[1].replace('Zoë', 'Conflicting') + '\n'
  const rejected = await h.cmd('movein.preview', bad)
  assert.equal(rejected.canApply, false)
  assert.ok(rejected.migrationReport.unmappedRecords.some(r => r.file === badPatients.name && r.blocking))

  const previewStart = performance.now()
  const preview = await h.cmd('movein.prepare', input)
  const previewMs = Math.round(performance.now() - previewStart)
  assert.equal(preview.canApply, true, JSON.stringify(preview.diagnostics.filter(r => r.severity === 'error')))
  assert.deepEqual(preview.counts, { patients: 720, appointments: 1080, notes: 211, balances: 160, insurance: 0, invoices: 160, authorizations: 0, claims: 0 })
  assert.deepEqual(preview.migrationReport.nativeFiles.map(({ kind, in: accepted, planned, omitted }) => [kind, accepted, planned, omitted]),
    [['patients', 722, 720, 2], ['calendar', 1085, 1080, 5], ['attendees', 1085, 1080, 5], ['notes', 213, 211, 2], ['invoices', 161, 160, 1]])
  const report = preview.migrationReport
  assert.equal(report.unmappedRecords.length, 15)
  assert.equal(report.retainedLinks.length, 2)
  assert.deepEqual(report.retainedLinks.map(r => [r.file, r.row, r.column, r.sourceId]), [
    [filesByName.calendar, 2, 'notes', '1938071352550430001'], [filesByName.attendees, 2, 'note', '1938071352550440001'],
  ])
  assert.ok(report.unmappedRecords.every(r => r.sourceId && r.row > 1 && !r.blocking))
  assert.ok(report.unmappedRecords.some(r => r.reason === 'cliniko_group_visit'))
  assert.ok(report.unmappedRecords.some(r => r.reason === 'cliniko_duplicate'))
  assert.ok(report.unmappedRecords.some(r => r.reason === 'cliniko_draft_note'))
  assert.ok(report.unmappedRecords.some(r => r.reason === 'cliniko_archived'))
  assert.ok(report.unmappedRecords.some(r => r.reason === 'cliniko_patient_missing'))
  assert.ok(report.fields.some(f => f.column === 'Notes' && f.target === null && f.examples.some(e => e.value.includes('records.example.com'))))
  assert.equal((await h.state()).clients.length, 0)
  await h.cmd('movein.cutover', { ...input, fingerprint: preview.fingerprint }, h.owner, 409)
  const accepted = { ...input, fingerprint: preview.fingerprint, mappingApproval: preview.mappingDigest, cutoverApproval: preview.fingerprint, acceptanceReason: 'Reviewed archived, duplicate, missing and unmatched records. Net USD balances checked independently. The Cliniko file link remains in the original.' }
  const appliedStart = performance.now()
  const applied = await h.cmd('movein.cutover', accepted)
  const appliedMs = Math.round(performance.now() - appliedStart)
  const replayStart = performance.now()
  const replay = await h.cmd('movein.cutover', accepted)
  const replayMs = Math.round(performance.now() - replayStart)
  assert.deepEqual(replay, applied)
  assert.deepEqual(applied.job.report.migrationReport, report)
  const tallies = {}
  for (const record of applied.records) tallies[record.kind] = (tallies[record.kind] ?? 0) + 1
  assert.deepEqual(tallies, { appointment: 1080, balance: 160, invoice: 160, note: 211, patient: 720 })
  const state = await h.state()
  assert.equal(state.clients.length, 720)
  const count = async table => (await h.db.prepare('SELECT count(*) AS count FROM ' + table).first()).count
  for (const [table, expected] of Object.entries({ bm_movein_jobs: 1, bm_appointments: 1080, bm_movein_notes: 211, bm_movein_balances: 160, bm_movein_invoices: 160, bm_staff: 3 })) assert.equal(await count(table), expected, table)
  await (await h.mf.getWorker()).scheduled({ scheduledTime: Date.parse('2031-01-10T15:30:00Z'), cron: '* * * * *' })
  for (const table of ['bm_visit_reminders', 'bm_intake_responses', 'bm_portal_links', 'bm_invoices']) assert.equal(await count(table), 0, table)
  assert.equal(h.mail.length, mailBefore)
  assert.equal(h.outboundRequests.length, requestsBefore)
  const spotChecksStarted = performance.now()

  for (const [index, [first, last, dob, practitioner, service, start, end]] of patients.entries()) {
    const i = index + 1
    const email = `client-${i}@example.com`, phone = `+1 512 555 0${100 + i}`
    const record = applied.records.find(r => r.source_id === `193807135255042000${i}`)
    const file = (await h.send('/api/balm/clients/' + record.target_id, undefined, h.owner)).value
    assert.deepEqual([file.client.first_name, file.client.last_name, file.client.date_of_birth, file.client.email, file.client.phone], [first, last, dob, email, phone])
    const visit = file.appointments[0]
    const status = i === 4 ? 'booked' : 'attended'
    assert.deepEqual([visit.start_at, visit.end_at, visit.practitioner_id, visit.service_id, visit.status, visit.patient_response],
      [start, end, staff.get(practitioner), services.get(service), status, 'awaiting'])
    const note = file.imported.notes[0], invoice = file.imported.invoices[0]
    assert.deepEqual([note.title, note.source_date, note.read_only, JSON.parse(note.source_provenance)], ['Therapy progress review', '2025-02-05', 1, { author: practitioner, authoredAt: '2025-02-05 08:10:00 -0600' }])
    const expectedText = `  [Question: Home programme]\n[Answer: Session ${i}, “steady” — 進歩.]\n` + (i === 1 ? 'Repeat movement, rest as reviewed. '.repeat(160).trimEnd() + '\n  End of original.  ' : '')
    assert.equal(note.body, expectedText)
    assert.deepEqual([invoice.reference, invoice.issued_on, invoice.billed_cents, invoice.balance_cents], [`193807135255049000${i}`, '2025-02-10', 15000, i % 2 ? 12500 : 0])
    if (i === 1) {
      const ownerPage = await h.send('/app/clients/' + record.target_id, undefined, h.owner)
      assert.equal(ownerPage.status, 200)
      for (const expected of [first, last, email, phone, practitioner, note.title, invoice.reference]) assert.ok(ownerPage.text.includes(expected), expected)
    }
    const day = await h.send('/api/balm/day-sheet.html?date=' + start.slice(0, 10) + '&id=' + staff.get(practitioner), undefined, h.owner)
    assert.equal(day.status, 200)
    const dayRow = day.text.split('</tr>').find(row => row.includes(first + ' ' + last))
    assert.ok(dayRow, 'patient visit appears on the owner day sheet')
    for (const expected of [practitioner, service, i % 2 ? 'North Loop Therapy' : 'Cedar Therapy']) assert.ok(dayRow.includes(expected), expected)
    const patientCookie = await portalLogin(h, email)
    const portal = await h.send('/portal/home', undefined, patientCookie)
    assert.equal(portal.status, 200)
    for (const expected of [first, last, email, phone, practitioner, service]) assert.ok(portal.text.includes(expected), expected)
    assert.doesNotMatch(portal.text, /Therapy progress review|End of original|Intake available|records\.example\.com/)
    const localTime = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(start))
    assert.ok(portal.text.includes(localTime), localTime)
    if (i !== 4) assert.match(portal.text, /attended/)
  }
  const archived = await h.form('/portal', { email: 'client-721@example.com' })
  const shared = await h.form('/portal', { email: 'nash.household@example.com' })
  assert.equal(archived.status, 200)
  assert.equal(shared.status, 200)
  assert.equal(h.mail.length, mailBefore + 5, 'only five deliberate patient sign-ins reached the local mail sink')
  console.log(JSON.stringify({ clinic: 'North Loop Rehabilitation', agentPrepareMs, previewMs, appliedMs, replayMs, spotChecksMs: Math.round(performance.now() - spotChecksStarted), tallies, spotChecks: 5, importOutbound: 0 }))
}
