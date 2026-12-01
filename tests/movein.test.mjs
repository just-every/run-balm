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
  const mappingPage = await response.text()
  assert.equal(response.status, 200)
  assert.match(mappingPage, /Map Jane Patient List columns/)
  const formFields = (html, fields) => Object.fromEntries(fields.map(field =>
    [field, html.match(new RegExp(`name="${field}" value="([^"]+)"`))?.[1]]))
  const original = ['bundleBase64', 'janeCsvBase64', 'janeCsvName']
  const mappedPreview = await h.form('/app/action?name=movein.prepare&returnTo=%2Fapp%2Fimport', {
    ...formFields(mappingPage, original),
    editJaneMapping: '1', expectedPatients: '12',
    janeColumn_sourceId: '1', janeColumn_firstName: '2', janeColumn_lastName: '4',
    janeColumn_email: '6', janeColumn_phone: '7', janeColumn_dateOfBirth: '15',
  }, h.owner)
  assert.equal(mappedPreview.status, 200)
  assert.match(mappedPreview.text, /Jane Patient List preview/)
  assert.match(mappedPreview.text, /María José Díaz.*maria@patients\.example.*\+1 206-555-0101/)
  assert.match(mappedPreview.text, /Mapped rows<\/td><td[^>]*>12<\/td>/)
  assert.match(mappedPreview.text, /Omitted columns.*Medical Alert.*Active/)
  assert.equal((await h.state()).clients.length, 0)

  const cutoverForm = [...mappedPreview.text.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map(match => match[0])
    .find(form => form.includes('name="cutoverApproval"'))
  assert.ok(cutoverForm)
  const approvals = formFields(cutoverForm, [...original, 'fingerprint', 'mappingApproval', 'cutoverApproval'])
  assert.ok(Object.values(approvals).every(Boolean))
  const cutover = '/app/action?name=movein.cutover&returnTo=%2Fapp%2Fimport'
  const reviewed = { ...approvals, acceptanceReason: 'Compared the Jane total and retained the omitted fields in the original export.' }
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

test('MOVE-003 Jane Patient List maps original columns, reviews identities and imports only after owner approval', () => run(async h => {
  await h.finishSetup()
  await h.cmd('settings.save', { clinicName: 'Lakeview Therapy', timeZone: 'America/Chicago' })
  const reception = await h.staff('Rosa', 'reception')
  const page = await h.send('/app/import', undefined, h.owner)
  assert.equal(page.status, 200, page.text)
  assert.match(page.text, /<option value="jane"/)
  const path = name => `/app/action?name=movein.${name}&returnTo=%2Fapp%2Fimport`
  const csv = '\uFEFFFile Number,Given,Surname,Born,Contact,Mobile,Referral source\r\n'
    + '00091,Camila,Rivera,04/23/1988,camila@patients.example,+1 202-555-0101,"Family, friend"\r\n'
    + '00092,Fern,Reed,03/19/1979,fern@patients.example,+1 202-555-0102,Self\r\n'
  const multipart = async (command, fields, cookie = h.owner) => {
    const body = new FormData()
    for (const [key, entry] of Object.entries(fields)) body.set(key, entry)
    const request = new Request(h.origin + path(command), { method: 'POST', headers: { origin: h.origin, cookie }, body })
    const response = await h.mf.dispatchFetch(request.url, { method: 'POST', headers: Object.fromEntries(request.headers), body: await request.arrayBuffer() })
    const html = await response.text()
    return { status: response.status, text: html }
  }
  const upload = (source, cookie) => multipart('prepare', {
    provider: 'jane', patients: new File([source], 'Patient List.csv', { type: 'text/csv' }),
  }, cookie)
  const value = (html, field) => [...html.matchAll(new RegExp(`name="${field}" value="([^"]+)"`, 'g'))].at(-1)?.[1]
  const columns = {
    editJaneMapping: '1', janeColumn_sourceId: '0', janeColumn_firstName: '1', janeColumn_lastName: '2',
    janeColumn_dateOfBirth: '3', janeColumn_email: '4', janeColumn_phone: '5', expectedPatients: '2',
  }
  const submitted = (html, fields) => Object.fromEntries(fields.map(key => [key, value(html, key)]))
  const carry = ['bundleBase64', 'janeCsvBase64', 'janeCsvName']
  const forms = html => [...html.matchAll(/<form[^>]*>[\s\S]*?<\/form>/g)].map(match => match[0])
  const map = (html, overrides = {}) => {
    const editor = forms(html).find(form => form.includes('name="editJaneMapping"'))
    assert.ok(editor)
    return multipart('prepare', { ...submitted(editor, carry), ...columns, ...overrides })
  }
  const approval = html => {
    const cutover = forms(html).find(form => form.includes('name="cutoverApproval"'))
    assert.ok(cutover)
    return submitted(cutover, [...carry, 'fingerprint', 'mappingApproval', 'cutoverApproval'])
  }
  const reviewInput = html => ({
    ...JSON.parse(Buffer.from(value(html, 'bundleBase64'), 'base64').toString()),
    files: [{ kind: 'patients', name: value(html, 'janeCsvName'), csv: Buffer.from(value(html, 'janeCsvBase64'), 'base64').toString() }],
  })

  assert.equal((await upload(csv, reception.cookie)).status, 403)
  const start = await upload(csv)
  assert.equal(start.status, 200, start.text)
  assert.match(start.text, /Map Jane Patient List columns/)
  assert.match(start.text, /1\. File Number/)
  assert.doesNotMatch(start.text, /Apply move-in/)
  assert.match(start.text, /enctype="multipart\/form-data"[^>]*movein\.prepare/)
  const source = reviewInput(start.text)
  assert.equal(source.files[0].csv, csv)
  const key = await h.cmd('agent.create', { label: 'Synthetic migration preparation', scopes: ['migration.prepare'] })
  const agent = await h.send('/api/balm/agent/command', { name: 'movein.prepare', input: source }, '', { authorization: 'Bearer ' + key.token })
  assert.equal(agent.status, 403)
  assert.doesNotMatch(agent.text, /Camila|patients\.example/)
  const unmapped = await h.cmd('movein.preview', source)
  assert.equal(unmapped.canApply, false)
  await h.cmd('movein.apply', { ...source, fingerprint: unmapped.fingerprint }, h.owner, 409)
  assert.equal((await h.state()).clients.length, 0)

  const invalid = await map(start.text, { janeColumn_lastName: '1' })
  assert.match(invalid.text, /Use each source column for at most one field/)
  assert.doesNotMatch(invalid.text, /Apply move-in/)

  const reviewed = await map(start.text, { expectedPatients: '3' })
  assert.equal(reviewed.status, 200, reviewed.text)
  for (const text of ['Patient matches', 'Camila Rivera', '00091', 'New patient', 'camila@patients.example',
    'Column mapping', 'Mapped rows', 'Omitted columns', '7. Referral source', 'Patient totals', 'Jane control total differs']) assert.ok(reviewed.text.includes(text), text)
  assert.equal((await h.state()).clients.length, 0)
  const approved = approval(reviewed.text)
  assert.ok(Object.values(approved).every(Boolean))
  assert.match(reviewed.text, /enctype="multipart\/form-data"[^>]*movein\.cutover/)
  const input = reviewInput(reviewed.text)
  assert.equal(input.files[0].csv, csv)
  const changed = { ...input, janeColumns: { ...input.janeColumns, phone: 6 } }
  await h.cmd('movein.cutover', { ...changed, fingerprint: approved.fingerprint, mappingApproval: approved.mappingApproval, cutoverApproval: approved.cutoverApproval }, h.owner, 409)
  assert.equal((await multipart('apply', { ...submitted(reviewed.text, carry), fingerprint: approved.fingerprint })).status, 409)
  const { cutoverApproval: _cutover, ...onlyMapping } = approved
  assert.equal((await multipart('cutover', onlyMapping)).status, 409)
  assert.equal((await multipart('cutover', approved)).status, 409)
  assert.equal((await h.state()).clients.length, 0)

  const acceptanceReason = 'Reviewed the filter count and left the referral column in the original export.'
  const applied = await multipart('cutover', { ...approved, acceptanceReason })
  assert.equal(applied.status, 200, applied.text.match(/<[^>]*role="alert"[^>]*>(.*?)<\//)?.[1])
  const state = await h.state()
  assert.equal(state.clients.length, 2)
  const camilaId = state.clients.find(c => c.first_name === 'Camila').id
  const chart = await h.send('/api/balm/clients/' + camilaId, undefined, h.owner)
  assert.equal(chart.value.client.phone, '+1 202-555-0101')
  const job = state.moveinJobs.find(j => j.provider === 'jane')
  const journal = await h.cmd('movein.journal', { jobId: job.id })
  assert.deepEqual(journal.records.map(r => r.source_id), ['00091', '00092'])
  assert.equal(journal.job.report.reconciliation.source.patients, 3)
  assert.equal(journal.job.report.reconciliation.planned.patients, 2)
  assert.deepEqual(journal.job.report.unmappedColumns.map(c => c.column), ['Referral source'])
  const { source_json } = await h.db.prepare('SELECT source_json FROM bm_movein_jobs WHERE id=?').bind(job.id).first()
  assert.equal(JSON.parse(source_json).bundle.files[0].csv, csv)

  const repeat = await map((await upload(csv)).text)
  assert.match(repeat.text, /<td data-label="Total">Already imported<\/td><td data-label="Patients">2<\/td>/)
  assert.match(repeat.text, /<td data-label="Total">New patients<\/td><td data-label="Patients">0<\/td>/)
  const withoutControl = await map(repeat.text, { expectedPatients: '' })
  assert.doesNotMatch(withoutControl.text, /<td data-label="Total">Jane control total<\/td>/)
  assert.match(repeat.text, /Applying it again changes nothing/)
  const repeated = await multipart('cutover', { ...approval(repeat.text), acceptanceReason })
  assert.equal(repeated.status, 200, repeated.text)
  assert.equal((await h.state()).moveinJobs.filter(j => j.provider === 'jane').length, 1)

  assert.equal((await multipart('cutover', approved, reception.cookie)).status, 403)
  await h.cmd('movein.journal', { jobId: job.id }, reception.cookie, 403)

  const duplicate = csv.split('\r\n')[0] + '\r\n'
    + '00093,Robin,Park,03/21/1982,robin@patients.example,,Self\r\n'
    + '00094,Robin,Park,03/21/1982,robin.other@patients.example,,Self\r\n'
  const ambiguous = await map((await upload(duplicate)).text)
  assert.equal(ambiguous.status, 200, ambiguous.text)
  assert.match(ambiguous.text, /Ambiguous identity/)
  assert.doesNotMatch(ambiguous.text, /Apply move-in/)
  const possible = csv.split('\r\n')[0] + '\r\n00095,Camila,Rivera,04/24/1988,camila@patients.example,,Self\r\n'
  const collision = await map((await upload(possible)).text, { expectedPatients: '1' })
  assert.equal(collision.status, 200, collision.text)
  assert.match(collision.text, /Possible match in Balm/)
  assert.match(collision.text, /Balm patient 1/)
  assert.doesNotMatch(collision.text, /Apply move-in/)
  const incomplete = csv.split('\r\n')[0] + '\r\n00096,Camila,Rivera,,,,Self\r\n'
  const incompleteReview = await map((await upload(incomplete)).text, { expectedPatients: '1' })
  assert.match(incompleteReview.text, /Possible match in Balm/)
  assert.doesNotMatch(incompleteReview.text, /Apply move-in/)
  assert.equal((await h.state()).clients.length, 2)

  await h.cmd('movein.undo', { jobId: job.id })
  assert.equal((await h.state()).clients.length, 0)
  const afterUndo = await map((await upload(csv)).text)
  assert.match(afterUndo.text, /<td data-label="Total">Previously undone<\/td><td data-label="Patients">2<\/td>/)
  assert.equal((await multipart('cutover', approval(afterUndo.text))).status, 200)
  assert.equal((await h.state()).clients.length, 0)

  const header = csv.split('\r\n')[0] + '\r\n'
  const sameName = header + '00101,Avery,Nguyen,,avery.one@patients.example,,Self\r\n'
    + '00102,Avery,Nguyen,,avery.two@patients.example,,Self\r\n'
  const distinct = await map((await upload(sameName)).text)
  assert.match(distinct.text, /<td data-label="Total">New patients<\/td><td data-label="Patients">2<\/td>/)
  assert.equal((await multipart('cutover', { ...approval(distinct.text), acceptanceReason })).status, 200)

  const firstSource = header + '00103,Éloïse,Bernard,04/23/1988,,,Self\r\n'
  const secondSource = header + '00104,E\u0301LOÏSE,Bernard,04/23/1988,,,Self\r\n'
  const firstReview = await map((await upload(firstSource)).text, { expectedPatients: '1' })
  const secondReview = await map((await upload(secondSource)).text, { expectedPatients: '1' })
  const cutovers = await Promise.all([firstReview, secondReview].map(page =>
    multipart('cutover', { ...approval(page.text), acceptanceReason })))
  assert.deepEqual(cutovers.map(result => result.status).sort(), [200, 409])
  const clients = (await h.state()).clients
  assert.equal(clients.length, 3)
  assert.equal(clients.filter(c => c.last_name === 'Bernard').length, 1)
}))
