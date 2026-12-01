import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { run } from './harness.mjs'
import { clinic } from './clinic.mjs'
import { fusionMoveIn } from './fusion-movein-journey.mjs'
import {agentFences, assertMapping, customFields, migrationBrowser} from './migration-agent-journey.mjs'

import { reconciliationInventory, reconciliationClaimCarry, reconciliationAuthorizationCarry, reconciliationInvoiceCarry } from './movein-reconciliation-journey.mjs'

test('Ensora Fusion Patients report moves in reviewed records once and stays within one clinic', () => run(fusionMoveIn))

const kinds = ['patients', 'appointments', 'notes', 'balances', 'insurance']
// The fixtures' booked appointments: two overlapping on the 2nd of the month after next and one on the 1st of the month after that, so they stay upcoming, outside the reminder window and in two months on any date.
const month = ahead => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + ahead); return d.toISOString().slice(0, 7) }
const dated = csv => csv.replaceAll('{{MONTH1}}', month(2)).replaceAll('{{MONTH2}}', month(3))
for (const provider of ['cliniko', 'webpt', 'simplepractice', 'jane']) {
  test(`CHART-009 AGENT-008 ${provider}: propose mapping, reconcile, owner-approved atomic cutover, duplicate-free repeat and whole-bundle undo`, () => run(async h => {
    await h.finishSetup()
    const { service, practitioners: [therapist] } = await clinic(h)
    const reception = await h.staff('Rosa', 'reception')
    const files = customFields(await Promise.all(kinds.map(async kind => ({ kind, name: `${kind}.csv`, csv: dated(await readFile(`tests/fixtures/movein/${provider}/${kind}.csv`, 'utf8')) }))))
    const input = { provider, files, practitionerId: therapist.id, serviceId: service.id, dateFormat: 'MDY' }
    await h.cmd('movein.preview', input, reception.cookie, 403)
    await h.cmd('movein.prepare', input, reception.cookie, 403)
    if(provider==='cliniko'){ await reconciliationInventory(h); await agentFences(h,input) }
    const preview = await h.cmd('movein.prepare', input)
    assertMapping(preview)
    assert.equal(preview.canApply, true, JSON.stringify(preview.diagnostics))
    assert.deepEqual(preview.counts, { patients: 2, appointments: 3, notes: 1, balances: 2, insurance: 2, invoices: 0, authorizations: 0, claims: 0 })
    assert.deepEqual(preview.reconciliation.source, preview.reconciliation.planned)
    assert.equal(Object.keys(preview.reconciliation.planned.appointmentsByMonth).length, 2)
    assert.equal(Object.values(preview.reconciliation.planned.balancesByPatient).reduce((a, b) => a + b), 16550)
    assert.ok(preview.unmappedColumns.some(c => c.column === 'Legacy flag'))
    assert.equal((await h.state()).clients.length, 0)
    await h.cmd('movein.cutover', { ...input, fingerprint: preview.fingerprint, acceptanceReason:'Checked source.' },h.owner,409)
    await h.cmd('movein.apply', { ...input, fingerprint: preview.fingerprint, acceptanceReason:'Checked source.' },h.owner,409)
    await h.cmd('movein.cutover', { ...input, fingerprint: preview.fingerprint, mappingApproval:preview.mappingDigest,acceptanceReason:'Checked source.' },h.owner,409)
    await h.cmd('movein.cutover', { ...input, fingerprint: preview.fingerprint, cutoverApproval:preview.fingerprint,acceptanceReason:'Checked source.' },h.owner,409)
    const changed = structuredClone(input)
    changed.files[0].csv = changed.files[0].csv.replace('Santos', 'Santos-Revised')
    await h.cmd('movein.apply', { ...changed, fingerprint: preview.fingerprint, acceptanceReason: 'Reviewed omissions.' }, h.owner, 409)
    assert.equal((await h.state()).clients.length, 0)
    const expectedTotals = structuredClone(preview.reconciliation.source)
    expectedTotals.patients = 3
    const balancePatient = Object.keys(expectedTotals.balancesByPatient)[0]
    expectedTotals.balancesByPatient[balancePatient] += 100
    const mismatch = await h.cmd('movein.preview', { ...input, expectedTotals })
    assert.ok(mismatch.reconciliation.mismatches.some(m => m.metric === 'patients'))
    assert.ok(mismatch.reconciliation.mismatches.some(m => m.metric === 'balancesByPatient:' + balancePatient))
    const difference=mismatch.migrationReport.balanceDifferences.find(d=>d.patientId===balancePatient)
    assert.equal(difference.differenceCents,100)
    assert.equal(difference.uploadedCents,difference.plannedCents)
    assert.match(difference.explanation,/no additional balance/)
    assert.ok(difference.records.every(r=>r.file==='balances.csv'&&r.row>=2))
    await h.cmd('movein.apply', { ...input, expectedTotals, fingerprint: mismatch.fingerprint }, h.owner, 409)
    assert.equal((await h.state()).clients.length, 0)
    const invalid=structuredClone(input)
    invalid.files.find(f=>f.kind==='balances').csv+='\nmissing-patient,12.00'
    const invalidReport=await h.cmd('movein.prepare',invalid)
    assert.ok(invalidReport.migrationReport.unmappedRecords.some(r=>r.reason==='missing_patient_reference'&&r.blocking&&r.explanations.some(e=>e.includes('patient ID absent'))))
    await h.cmd('movein.cutover',{...invalid,fingerprint:invalidReport.fingerprint,mappingApproval:invalidReport.mappingDigest,cutoverApproval:invalidReport.fingerprint,acceptanceReason:'Cannot override invalid references.'},h.owner,409)
    assert.equal((await h.state()).clients.length,0)
    const accepted = { ...input, fingerprint: preview.fingerprint, mappingApproval:preview.mappingDigest,cutoverApproval:preview.fingerprint, acceptanceReason: 'Checked converted reports and omitted custom fields; retained original chart packages separately.' }
    await h.cmd('hosting.mode',{mode:'blocked',reason:'Synthetic readiness changed after review',attest:true})
    await h.cmd('movein.cutover',accepted,h.owner,409)
    assert.equal((await h.state()).clients.length,0)
    await h.cmd('hosting.mode',{mode:'demo',reason:'Synthetic cutover data only',attest:true})
    const applied = await h.cmd('movein.cutover', accepted)
    assert.equal(applied.job.state, 'applied')
    assert.equal(applied.records.length, 10)
    const approvals=(await h.db.prepare('SELECT subject_type,sha256 FROM bm_approvals WHERE subject_id IN (?,?)').bind(applied.job.id+':mapping',applied.job.id+':cutover').all()).results
    assert.ok(approvals.some(a=>a.subject_type==='movein.mapping'&&a.sha256===preview.mappingDigest))
    assert.ok(approvals.some(a=>a.subject_type==='movein.cutover'&&a.sha256===preview.fingerprint))
    assert.deepEqual(applied.job.report.migrationReport,preview.migrationReport)
    const state = await h.state()
    assert.equal(state.clients.length, 2)
    assert.equal(state.appointments.length, 3)
    const clientId = preview.patients[0].id
    const ownerFile = (await h.send('/api/balm/clients/' + clientId, undefined, h.owner)).value
    assert.equal(ownerFile.imported.notes.length, 1)
    assert.match(ownerFile.imported.notes[0].body, /Synthetic historical/)
    assert.equal(ownerFile.imported.notes[0].read_only, 1)
    const historical=await h.send('/api/balm/clients/'+clientId+'/history?historyType=historical_note&historyText=Synthetic%20historical',undefined,h.owner)
    assert.equal(historical.status,200,historical.text)
    assert.deepEqual(historical.value.entries.map(r=>r.id),[ownerFile.imported.notes[0].id])
    const sourceDate=ownerFile.imported.notes[0].source_date
    assert.equal((await h.send('/api/balm/clients/'+clientId+'/history?historyType=historical_note&historyFrom='+sourceDate+'&historyTo='+sourceDate,undefined,h.owner)).value.total,1)
    assert.equal(ownerFile.imported.balances[0].amount_cents, 12550)
    assert.equal(ownerFile.imported.insurance.length, 1)
    const desk = await h.send('/api/balm/clients/' + clientId, undefined, reception.cookie)
    assert.equal(desk.value.imported.notes, null)
    assert.doesNotMatch(desk.text, /Synthetic historical/)
    const clinician = await h.send('/api/balm/clients/' + clientId, undefined, therapist.cookie)
    assert.equal(clinician.value.imported.notes.length, 1)
    const repeatedPreview = await h.cmd('movein.preview', input)
    assert.equal(repeatedPreview.canApply, true)
    const repeat = await h.cmd('movein.apply', accepted)
    assert.equal(repeat.job.id, applied.job.id)
    assert.equal((await h.state()).appointments.length, 3)
    await h.cmd('client.erase', { id: clientId }, h.owner, 409)
    const journal = await h.cmd('movein.journal', { jobId: applied.job.id })
    assert.deepEqual(journal.job.report.reconciliation, preview.reconciliation)
    await (await h.mf.getWorker()).scheduled({ scheduledTime: Date.now(), cron: '* * * * *' })
    const undone = await h.cmd('movein.undo', { jobId: applied.job.id })
    assert.equal(undone.job.state, 'undone')
    const end = await h.state()
    assert.equal(end.clients.length, 0)
    assert.equal(end.appointments.length, 0)
    assert.equal((await h.cmd('movein.undo', { jobId: applied.job.id })).job.state, 'undone')
    if(provider==='cliniko'){ await migrationBrowser(h,input); await reconciliationInvoiceCarry(h,reception,therapist); await reconciliationClaimCarry(h,reception); await reconciliationAuthorizationCarry(h,therapist,service,reception) }
  },{browserHttps:!!process.env.BALM_UI_SCREENSHOTS}))
}

test('downloaded WebPT reports and SimplePractice spreadsheets move in through the page, including a clinic-size patient list', () => run(async h => {
  await h.finishSetup()
  const { service, practitioners: [therapist] } = await clinic(h)
  await h.cmd('settings.save', { clinicName: 'Lakeview Therapy', timeZone: 'America/Chicago', taxId: '36-4829175', address: '100 Example Street, Chicago IL' })
  const input = { provider: 'webpt', practitionerId: therapist.id, serviceId: service.id, files: [
    { kind: 'appointments', name: 'Scheduled Visits.csv', csv: await readFile('tests/fixtures/movein/webpt-scheduled-visits-native.csv', 'utf8') },
    { kind: 'patients', name: 'Patient Lists.csv', csv: await readFile('tests/fixtures/movein/webpt-patient-lists-native.csv', 'utf8') },
  ] }
  const preview = await h.cmd('movein.preview', input)
  assert.equal(preview.canApply, true, JSON.stringify(preview.diagnostics))
  assert.equal(preview.patients.length, 2)
  assert.equal(preview.appointments.length, 3)
  assert.ok(preview.diagnostics.some(d => d.code === 'webpt_status_not_recorded'))
  assert.equal(preview.appointments.filter(a => a.status === 'booked').length, 2)
  assert.ok(preview.appointments.some(a => a.startAt.endsWith('14:00:00.000Z')))
  assert.ok(preview.appointments.some(a => a.startAt.endsWith('15:00:00.000Z')))
  const applied = await h.cmd('movein.apply', { ...input, fingerprint: preview.fingerprint, acceptanceReason: 'Checked patient links, one therapist, one service and omitted columns against the reports.' })
  const charts = await Promise.all(preview.patients.map(p => h.send('/api/balm/clients/' + p.id, undefined, h.owner)))
  assert.equal(charts.reduce((count, chart) => count + chart.value.appointments.length, 0), 3)
  assert.equal(applied.records.filter(r => r.kind === 'appointment').length, 3)
  await h.cmd('movein.undo', { jobId: applied.job.id })

  const large = { provider: 'webpt', files: [{ kind: 'patients', name: 'Patient Lists.csv', csv: 'Patient Name,Date of Birth,Email,Phone\n' + Array.from({ length: 1284 }, (_, i) => `Patient${i} Example,01/15/1980,patient${i}@patients.example,+1 202-555-0101`).join('\n') }] }
  const bigPreview = await h.cmd('movein.preview', large)
  assert.equal(bigPreview.canApply, true, JSON.stringify(bigPreview.diagnostics))
  const big = await h.cmd('movein.apply', { ...large, fingerprint: bigPreview.fingerprint, acceptanceReason: 'Checked all names and the source patient count.' })
  assert.equal(big.records.length, 1284)
  assert.equal((await h.state()).clients.length, 1284)
  assert.equal((await h.cmd('movein.apply', { ...large, fingerprint: bigPreview.fingerprint, acceptanceReason: 'Checked again.' })).job.id, big.job.id)
  await h.cmd('movein.undo', { jobId: big.job.id })
  assert.equal((await h.state()).clients.length, 0)

  const { read, write, utils } = await import('xlsx')
  const book = read(await readFile('tests/fixtures/movein/simplepractice-client-details-report.csv', 'utf8'), { type: 'string' })
  const body = new FormData()
  body.set('provider', 'simplepractice')
  body.set('patients', new File([write(book, { type: 'array', bookType: 'xlsx' })], 'Client details.xlsx'))
  const upload = new Request(h.origin + '/app/action?name=movein.preview&returnTo=%2Fapp%2Fimport', { method: 'POST', headers: { origin: h.origin, cookie: h.owner }, body })
  const response = await h.mf.dispatchFetch(upload.url, { method: 'POST', headers: Object.fromEntries(upload.headers), body: await upload.arrayBuffer() })
  const html = await response.text()
  assert.equal(response.status, 200, html)
  assert.match(html, /Maya Santos/)
  assert.match(html, /Elliot Reed/)
  const reviewed = Object.fromEntries(['bundleBase64', 'fingerprint'].map(name => [name, html.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1]]))
  assert.ok(reviewed.bundleBase64 && reviewed.fingerprint)
  const imported = await h.form('/app/action?name=movein.apply&returnTo=%2Fapp%2Fimport', { ...reviewed, acceptanceReason: 'Checked the original report and omitted columns.', confirm: 'on' }, h.owner)
  assert.equal(imported.status, 200, imported.text)
  const moved = await h.state()
  assert.equal(moved.clients.length, 2)
  await h.cmd('movein.undo', { jobId: moved.moveinJobs.find(j => j.provider === 'simplepractice').id })

  const legacy = utils.book_new()
  utils.book_append_sheet(legacy, utils.aoa_to_sheet([
    ['Name (Last)', 'Name (First)', 'Patient ID', 'Email', 'Home Phone', 'Cell Phone', 'Date of Birth', 'Primary Insurance', 'Primary Subscriber ID'],
    ['Rivera', 'Ana', '0001001', 'ana@patients.example', '+1 202-555-0101', '+1 202-555-0102', new Date('1987-05-14T00:00:00Z'), 'Example Health Plan', 'MEMBER1001'],
  ]), 'Patients')
  const excel = new FormData()
  excel.set('provider', 'webpt')
  excel.set('patients', new File([write(legacy, { type: 'array', bookType: 'biff8' })], 'Patients.xls'))
  const native = new Request(upload.url, { method: 'POST', headers: { origin: h.origin, cookie: h.owner }, body: excel })
  const nativeResponse = await h.mf.dispatchFetch(native.url, { method: 'POST', headers: Object.fromEntries(native.headers), body: await native.arrayBuffer() })
  const nativeHtml = await nativeResponse.text()
  assert.equal(nativeResponse.status, 200, nativeHtml)
  const source = JSON.parse(Buffer.from(nativeHtml.match(/name="bundleBase64" value="([^"]+)"/)[1], 'base64').toString())
  const nativePreview = await h.cmd('movein.preview', source)
  assert.equal(nativePreview.canApply, true, JSON.stringify(nativePreview.diagnostics))
  assert.equal(nativePreview.patients[0].sourceId, '0001001')
  assert.equal(nativePreview.patients[0].dateOfBirth, '1987-05-14')
  assert.equal(nativePreview.patients[0].phone, '+1 202-555-0102')
  assert.equal(nativePreview.insurance[0].memberId, 'MEMBER1001')
}))

test('Jane Patient List CSV moves through owner review with stable patient numbers and clinic isolation', () => run(async h => {
  await h.finishSetup()
  await h.cmd('settings.save', { clinicName: 'Harbor Therapy', timeZone: 'America/Los_Angeles' })
  const page = await h.send('/app/import', undefined, h.owner)
  assert.equal(page.status, 200)
  assert.ok(/<option value="jane"\s*>Jane<\/option>/.test(page.text), 'Jane is selectable')

  const name = 'HarborTherapy_Patients_19250101_20261130.csv'
  const csv = await readFile('tests/fixtures/movein/jane-patient-list-native.csv', 'utf8')
  const input = csv => ({ provider: 'jane', files: [{ kind: 'patients', name, csv }] })
  const invalid = await h.cmd('movein.preview', input(csv))
  assert.equal(invalid.canApply, false)
  assert.deepEqual(invalid.reconciliation.mismatches, [{ metric: 'patients', source: 14, planned: 12 }])
  assert.equal(invalid.migrationReport.files[0].records, 14)
  assert.ok(invalid.diagnostics.some(d => d.file === name && d.row === 15 && d.column === 'Patient Number' && /same patient/.test(d.message)))
  assert.ok(invalid.diagnostics.some(d => d.file === name && d.row === 16 && d.column === 'Patient Number' && /blank/.test(d.message)))
  await h.cmd('movein.apply', { ...input(csv), fingerprint: invalid.fingerprint, acceptanceReason: 'Test that a reason cannot waive row errors.' }, h.owner, 409)
  assert.equal((await h.state()).clients.length, 0)

  // Use the export with both diagnosed rows corrected at the source.
  const clean = csv.trimEnd().split('\n').slice(0, -2).join('\n') + '\n'
  const body = new FormData()
  body.set('provider', 'jane')
  body.set('patients', new File([clean], name, { type: 'text/csv' }))
  body.set('expectedPatients', '12')
  const upload = new Request(h.origin + '/app/action?name=movein.prepare&returnTo=%2Fapp%2Fimport', { method: 'POST', headers: { origin: h.origin, cookie: h.owner }, body })
  const response = await h.mf.dispatchFetch(upload.url, { method: 'POST', headers: Object.fromEntries(upload.headers), body: await upload.arrayBuffer() })
  const html = await response.text()
  assert.equal(response.status, 200, html)
  assert.match(html, /Jane preview/)
  assert.match(html, /María José Díaz · Apr 12, 1989<div>Email: maria@patients\.example<\/div><div>Phone: \+1 206-555-0101<\/div>/)
  assert.match(html, /All compared totals match/)
  assert.match(html, /columns left out:.*Medical Alert.*Active/)
  assert.equal((await h.state()).clients.length, 0)

  const approvals = Object.fromEntries(['bundleBase64', 'fingerprint', 'mappingApproval', 'cutoverApproval'].map(field =>
    [field, html.match(new RegExp(`name="${field}" value="([^"]+)"`))?.[1]]))
  assert.ok(Object.values(approvals).every(Boolean))
  const cutover = '/app/action?name=movein.cutover&returnTo=%2Fapp%2Fimport'
  const reviewed = { ...approvals, expectedPatients: '12', acceptanceReason: 'Compared the Jane total and retained the omitted fields in the original export.' }
  const { mappingApproval: _mappingApproval, ...unapproved } = reviewed
  assert.equal((await h.form(cutover, unapproved, h.owner)).status, 409)
  assert.equal((await h.state()).clients.length, 0)
  const imported = await h.form(cutover, reviewed, h.owner)
  assert.equal(imported.status, 200, imported.text)
  const state = await h.state()
  assert.equal(state.clients.length, 12)
  const job = state.moveinJobs.find(job => job.provider === 'jane')
  const journal = await h.cmd('movein.journal', { jobId: job.id })
  const clientId = sourceId => journal.records.find(r => r.source_id === sourceId).target_id
  const clients = new Map()
  for (const sourceId of ['000741', '742', '743', '744', '745', '746']) {
    const chart = await h.send('/api/balm/clients/' + clientId(sourceId), undefined, h.owner)
    assert.equal(chart.status, 200, chart.text)
    clients.set(sourceId, chart.value.client)
  }
  const client = sourceId => clients.get(sourceId)
  assert.deepEqual(
    [client('000741').first_name, client('000741').last_name, client('000741').date_of_birth, client('000741').email, client('000741').phone],
    ['María José', 'Díaz', '1989-04-12', 'maria@patients.example', '+1 206-555-0101'],
  )
  assert.equal(client('742').first_name, 'Jordan "Jo"')
  assert.equal(client('742').last_name, 'O’Neil, Jr.')
  assert.equal(client('742').phone, null)
  assert.equal(client('743').date_of_birth, '2000-02-29')
  assert.equal(client('743').email, null)
  assert.equal(client('744').last_name, '王')
  assert.equal(client('744').date_of_birth, null)
  assert.equal(client('745').email, client('746').email)
  assert.notEqual(client('745').id, client('746').id)
  assert.deepEqual(journal.job.report.migrationReport.fields.filter(field => ['Patient Number', 'Birth Date', 'Mobile Phone', 'Home Phone'].includes(field.column)).map(field => [field.column, field.target]),
    [['Patient Number', 'sourceId'], ['Mobile Phone', 'phone'], ['Home Phone', null], ['Birth Date', 'dateOfBirth']])
  const mapped = new Set(['Patient Number', 'First Name', 'Last Name', 'Birth Date', 'Email', 'Mobile Phone'])
  assert.deepEqual(journal.job.report.unmappedColumns.map(c => c.column), clean.split('\n')[0].split(',').filter(column => !mapped.has(column)))
  const repeat = await h.form(cutover, reviewed, h.owner)
  assert.equal(repeat.status, 200, repeat.text)
  const repeated = await h.state()
  assert.equal(repeated.clients.length, 12)
  assert.deepEqual(repeated.moveinJobs.map(job => job.id), [job.id])

  const correctedInput = input(clean.replace('María José', 'María').replace('1989-04-12', '1989-04-13'))
  const corrected = await h.cmd('movein.preview', correctedInput)
  assert.equal(corrected.canApply, false)
  assert.ok(corrected.diagnostics.some(d => d.code === 'existing_patient' && d.file === name && d.row === 2))
  await h.cmd('movein.apply', { ...correctedInput, fingerprint: corrected.fingerprint, acceptanceReason: 'Reviewed the updated listing.' }, h.owner, 409)
  assert.equal((await h.state()).clients.length, 12)

  // Balm uses one D1 database per installation. Exercise a second real Worker and owner.
  await run(async other => {
    await other.finishSetup()
    await other.cmd('movein.cutover', input(clean), h.owner, 401)
    await other.cmd('movein.journal', { jobId: job.id }, other.owner, 404)
    const lookup = await other.send('/api/balm/clients/' + clientId('000741'), undefined, other.owner)
    assert.equal(lookup.status, 404)
    assert.equal((await other.state()).clients.length, 0)
    const otherCsv = clean.split('\n').slice(0, 2).join('\n').replace('María José', 'Isabel')
    const otherInput = input(otherCsv)
    const preview = await other.cmd('movein.preview', otherInput)
    await other.cmd('movein.apply', { ...otherInput, fingerprint: preview.fingerprint, acceptanceReason: 'Checked this clinic’s original list.' })
    assert.deepEqual((await other.state()).clients.map(c => c.first_name), ['Isabel'])
    assert.equal((await h.state()).clients.find(c => c.id === clientId('000741')).first_name, 'María José')
  }, { auth: { OWNER_EMAIL: 'owner@another-clinic.example' } })

  const undone = await h.form('/app/action?name=movein.undo&returnTo=%2Fapp%2Fimport', { jobId: job.id }, h.owner)
  assert.equal(undone.status, 200, undone.text)
  assert.equal((await h.state()).clients.length, 0)
  assert.equal((await h.cmd('movein.journal', { jobId: job.id })).job.state, 'undone')
}))
